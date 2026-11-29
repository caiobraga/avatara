/**
 * Visuais (roupas) do avatar. Dois caminhos para a imagem do visual novo:
 * - IA: o FLUX.2 (Workers AI) troca só a roupa no quadro do vídeo de
 *   consentimento, e a pessoa escolhe uma de 3 opções;
 * - câmera: a pessoa grava alguns segundos já com a roupa.
 * A imagem vira outro avatar realista da Anam. Antes, o Claude confere que o
 * rosto é o mesmo do vídeo de consentimento: o visual novo nunca põe o rosto de
 * outra pessoa na licença (nem um rosto que a IA mudou). Só no servidor.
 */

import Anthropic from "@anthropic-ai/sdk";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { creatorConsents, creatorOutfits, type Creator, type CreatorOutfit } from "@/db/schema";
import { AnamError, anamConfigured, createAvatarFromPhoto, deleteAvatar } from "./anam";
import { CLAUDE_MODEL, claudeConfigured } from "./claude";
import { QuotaError, takeQuota } from "./guard";
import { newId } from "./ids";
import { copyToBlob, deleteBlobs, deletePrefix, getBlob, keyFromPublicUrl, putBlob } from "./media";
import { OUTFIT_PRESETS, outfitRefusal } from "./outfit-presets";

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

/** Revogação: apaga todos os visuais (Anam, R2 e banco) e as opções geradas. */
export async function deleteAllOutfits(creatorId: string): Promise<void> {
  for (const o of await listOutfits(creatorId)) await eraseOutfit(o);
  await deletePrefix(draftPrefix(creatorId));
}

// ---------------------------------------------------------------- Roupas geradas por IA

const IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-9b";
const DRAFTS = 3;

function draftPrefix(creatorId: string) {
  return `outfit-drafts/${creatorId}/`;
}

/** Instrução para o FLUX.2: a mesma pessoa e o mesmo enquadramento, só a roupa muda. */
function outfitPrompt(clothing: string): string {
  return (
    "Keep the exact same person: same face, facial features, skin tone, hairstyle, expression, head position and framing. " +
    `Change only the clothing to: ${clothing}. Fully clothed, appropriate for a professional video. ` +
    "Photorealistic front-facing head-and-shoulders portrait, soft even lighting, plain light gray background."
  );
}

async function runFlux(reference: Blob, prompt: string, seed: number): Promise<Blob> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("input_image_0", reference, "referencia.jpg");
  form.append("width", "768");
  form.append("height", "1024");
  form.append("seed", String(seed));
  const req = new Response(form);
  const out = (await getCloudflareContext().env.AI.run(IMAGE_MODEL as never, {
    multipart: { body: req.body, contentType: req.headers.get("content-type") ?? "" },
  } as never)) as { image?: string };
  if (!out?.image) throw new Error("O modelo não devolveu a imagem.");
  return new Blob([Buffer.from(out.image, "base64")], { type: "image/jpeg" });
}

export interface OutfitDraft {
  id: string;
  /** A imagem para a tela escolher (data: URL; o arquivo fica no R2 até criar o visual). */
  dataUrl: string;
}

/**
 * Gera 3 opções de roupa a partir de um botão pronto (presetId) ou de uma
 * descrição. As opções anteriores deste criador são apagadas.
 */
export async function generateOutfitDrafts(creator: Creator, input: { presetId?: string; description?: string }): Promise<OutfitDraft[]> {
  if (creator.demo) throw new OutfitError("Avatares de demonstração não ganham visuais novos.", 403);
  if (creator.consentStatus !== "accepted" || !creator.licenseActive) {
    throw new OutfitError("O avatar precisa da licença ativa para ganhar um visual novo.", 409);
  }
  const preset = OUTFIT_PRESETS.find((p) => p.id === input.presetId);
  const description = (input.description ?? "").trim();
  if (!preset) {
    const refused = outfitRefusal(description);
    if (refused) throw new OutfitError(refused);
  }
  const reference = await consentFrame(creator.id);
  if (!reference) throw new OutfitError("Não achamos o vídeo de consentimento para usar de referência.", 409);
  try {
    await takeQuota("image");
  } catch (err) {
    if (err instanceof QuotaError) throw new OutfitError(err.message, 429);
    throw err;
  }
  await deletePrefix(draftPrefix(creator.id));
  const prompt = outfitPrompt(preset ? preset.prompt : description);
  const base = Math.floor(Math.random() * 1_000_000);
  const results = await Promise.allSettled(Array.from({ length: DRAFTS }, (_, i) => runFlux(reference, prompt, base + i * 7919)));
  const drafts: OutfitDraft[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") {
      console.error(JSON.stringify({ event: "outfit.draft_failed", creatorId: creator.id, error: String(r.reason) }));
      continue;
    }
    const id = newId();
    await putBlob(`${draftPrefix(creator.id)}${id}.jpg`, r.value, "image/jpeg");
    drafts.push({ id, dataUrl: `data:image/jpeg;base64,${await toBase64(r.value)}` });
  }
  if (!drafts.length) throw new OutfitError("A IA não conseguiu gerar a roupa agora. Tente de novo.", 502);
  return drafts;
}

/** Cria o visual com a opção que a pessoa escolheu (o rosto ainda passa pela conferência). */
export async function createOutfitFromDraft(creator: Creator, input: { draftId: string; name: string }): Promise<CreatorOutfit> {
  if (!/^[\w-]{6,40}$/.test(input.draftId)) throw new OutfitError("Opção inválida.");
  const frame = await getBlob(`${draftPrefix(creator.id)}${input.draftId}.jpg`);
  if (!frame) throw new OutfitError("Esta opção expirou. Gere as roupas de novo.", 410);
  const outfit = await createOutfit(creator, { name: input.name, frame: new Blob([await frame.arrayBuffer()], { type: "image/jpeg" }) });
  await deletePrefix(draftPrefix(creator.id));
  return outfit;
}
