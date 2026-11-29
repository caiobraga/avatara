/**
 * Visuais (roupas) do avatar. A pessoa grava alguns segundos de frente, já com a
 * roupa; um quadro desse vídeo vira outro avatar realista da Anam. Antes, o
 * Claude confere que o rosto é o mesmo do vídeo de consentimento: o visual novo
 * nunca põe o rosto de outra pessoa na licença. Só no servidor.
 */

import Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { creatorConsents, creatorOutfits, type Creator, type CreatorOutfit } from "@/db/schema";
import { AnamError, anamConfigured, createAvatarFromPhoto, deleteAvatar } from "./anam";
import { CLAUDE_MODEL, claudeConfigured } from "./claude";
import { QuotaError, takeQuota } from "./guard";
import { newId } from "./ids";
import { copyToBlob, deleteBlobs, getBlob, keyFromPublicUrl, putBlob } from "./media";

/** Visuais por criador, além do principal (cada um é um avatar pago na Anam). */
export const MAX_OUTFITS = 6;
/** Limite da Anam para a foto do avatar. */
const MAX_FRAME_BYTES = 4_500_000;

export class OutfitError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export async function listOutfits(creatorId: string): Promise<CreatorOutfit[]> {
  return db.select().from(creatorOutfits).where(eq(creatorOutfits.creatorId, creatorId)).orderBy(desc(creatorOutfits.createdAt));
}

export async function getOutfit(creatorId: string, outfitId: string): Promise<CreatorOutfit | null> {
  const [row] = await db
    .select()
    .from(creatorOutfits)
    .where(and(eq(creatorOutfits.creatorId, creatorId), eq(creatorOutfits.id, outfitId)));
  return row ?? null;
}

/** O quadro do vídeo de consentimento aceito mais recente: o rosto de quem licenciou. */
async function consentFrame(creatorId: string): Promise<Blob | null> {
  const [row] = await db
    .select({ frameKey: creatorConsents.frameKey })
    .from(creatorConsents)
    .where(and(eq(creatorConsents.creatorId, creatorId), eq(creatorConsents.status, "accepted"), isNotNull(creatorConsents.frameKey)))
    .orderBy(desc(creatorConsents.createdAt))
    .limit(1);
  return row?.frameKey ? getBlob(row.frameKey) : null;
}

async function toBase64(blob: Blob): Promise<string> {
  return Buffer.from(await blob.arrayBuffer()).toString("base64");
}

/**
 * O Claude compara as duas fotos. Devolve null se for a mesma pessoa, ou o motivo
 * para mostrar na tela. Na dúvida, recusa.
 */
async function checkSameFace(reference: Blob, candidate: Blob): Promise<string | null> {
  const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
  const msg = await client.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 300,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Foto A: a pessoa que autorizou o uso do próprio rosto." },
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: await toBase64(reference) } },
          { type: "text", text: "Foto B: o quadro novo, com outra roupa." },
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: await toBase64(candidate) } },
          {
            type: "text",
            text:
              "Confira, para um sistema de consentimento de avatar: (1) a foto B tem exatamente um rosto, de frente e visível; " +
              "(2) é a mesma pessoa da foto A (roupa, cabelo preso ou solto, maquiagem e luz podem mudar). " +
              'Responda só com JSON: {"oneFace": boolean, "samePerson": boolean, "motivo": "frase curta em português para a pessoa"}.',
          },
        ],
      },
    ],
  });
  const text = msg.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  let verdict: { oneFace?: boolean; samePerson?: boolean; motivo?: string } = {};
  try {
    verdict = json ? JSON.parse(json) : {};
  } catch {
    verdict = {};
  }
  if (verdict.oneFace !== true) return verdict.motivo || "Grave de frente, só você no quadro, com o rosto bem visível.";
  if (verdict.samePerson !== true) return "O rosto não parece o mesmo do vídeo de consentimento. Só você pode criar visuais do seu avatar.";
  return null;
}

/** Cria um visual: confere o rosto, cria o avatar na Anam e guarda a foto e o vídeo parado no R2. */
export async function createOutfit(creator: Creator, input: { name: string; frame: Blob }): Promise<CreatorOutfit> {
  if (creator.demo) throw new OutfitError("Avatares de demonstração não ganham visuais novos.", 403);
  if (creator.consentStatus !== "accepted" || !creator.licenseActive) {
    throw new OutfitError("O avatar precisa da licença ativa para ganhar um visual novo.", 409);
  }
  if (!anamConfigured()) throw new OutfitError("O avatar realista não está configurado.", 503);
  if (!claudeConfigured()) throw new OutfitError("Não dá para conferir o rosto agora. Tente mais tarde.", 503);
  const name = input.name.trim().slice(0, 40) || "Visual novo";
  const { frame } = input;
  if (frame.type !== "image/jpeg" || frame.size === 0 || frame.size > MAX_FRAME_BYTES) {
    throw new OutfitError("A foto do vídeo não veio certa. Grave de novo.");
  }
  if ((await listOutfits(creator.id)).length >= MAX_OUTFITS) {
    throw new OutfitError(`Você já tem ${MAX_OUTFITS} visuais. Apague um para criar outro.`, 409);
  }

  const reference = await consentFrame(creator.id);
  if (!reference) throw new OutfitError("Não achamos o vídeo de consentimento para conferir o rosto.", 409);
  const refused = await checkSameFace(reference, frame).catch((err) => {
    console.error(JSON.stringify({ event: "outfit.face_check_failed", creatorId: creator.id, error: String(err) }));
    throw new OutfitError("Não deu para conferir o rosto agora. Tente de novo.", 502);
  });
  if (refused) throw new OutfitError(refused, 422);

  try {
    await takeQuota("avatar");
  } catch (err) {
    if (err instanceof QuotaError) throw new OutfitError("O limite de avatares novos de hoje acabou. Tente amanhã.", 429);
    throw err;
  }

  const id = newId();
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  const frameKey = await putBlob(`outfits/${creator.id}/${id}-quadro.jpg`, frame, "image/jpeg");
  let avatar;
  try {
    avatar = await createAvatarFromPhoto({ displayName: `${creator.name} · ${name}`, photo: frame });
  } catch (err) {
    await deleteBlobs([frameKey]);
    console.error(JSON.stringify({ event: "outfit.avatar_failed", creatorId: creator.id, error: String(err) }));
    throw new OutfitError(
      err instanceof AnamError && err.status && err.status < 500
        ? "A foto não serviu para o avatar. Grave de frente, com boa luz e o rosto inteiro no quadro."
        : "O avatar não ficou pronto agora. Tente de novo em alguns minutos.",
      502,
    );
  }
  const image = avatar.portraitImageUrl ?? avatar.imageUrl;
  const [portrait, idle] = await Promise.all([
    image ? copyToBlob(`avatars/${slug}-${avatar.id}.jpg`, image) : null,
    avatar.idleVideoUrl ? copyToBlob(`avatars/${slug}-${avatar.id}-idle.mp4`, avatar.idleVideoUrl) : null,
  ]);
  const row: CreatorOutfit = {
    id,
    creatorId: creator.id,
    name,
    anamAvatarId: avatar.id,
    imageUrl: portrait ?? image ?? creator.imageUrl,
    previewVideoUrl: idle,
    frameKey,
    createdAt: new Date().toISOString(),
  };
  await db.insert(creatorOutfits).values(row);
  return row;
}

async function eraseOutfit(o: CreatorOutfit): Promise<void> {
  try {
    await deleteAvatar(o.anamAvatarId);
  } catch (err) {
    console.error(JSON.stringify({ event: "outfit.anam_delete_failed", outfitId: o.id, avatarId: o.anamAvatarId, error: String(err) }));
  }
  await deleteBlobs([o.frameKey, keyFromPublicUrl(o.imageUrl), keyFromPublicUrl(o.previewVideoUrl)]);
  await db.delete(creatorOutfits).where(eq(creatorOutfits.id, o.id));
}

export async function deleteOutfit(creatorId: string, outfitId: string): Promise<boolean> {
  const o = await getOutfit(creatorId, outfitId);
  if (!o) return false;
  await eraseOutfit(o);
  return true;
}

/** Revogação: apaga todos os visuais (Anam, R2 e banco). */
export async function deleteAllOutfits(creatorId: string): Promise<void> {
  for (const o of await listOutfits(creatorId)) await eraseOutfit(o);
}
