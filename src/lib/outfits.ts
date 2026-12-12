/**
 * Visuais (roupas) do avatar. O FLUX.2 (Workers AI) troca só a roupa no quadro
 * do vídeo de consentimento, a pessoa escolhe uma de 3 opções, e a imagem vira
 * outro avatar realista da Anam. A imagem sempre nasce do quadro de quem
 * consentiu: não há envio de foto, então nenhum rosto de outra pessoa entra na
 * licença. Só no servidor.
 */

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { creatorConsents, creatorOutfits, creators, type Creator, type CreatorOutfit } from "@/db/schema";
import { AnamError, anamConfigured, createAvatarFromPhoto, deleteAvatar } from "./anam";
import { QuotaError, refundQuota, takeQuota } from "./guard";
import { newId } from "./ids";
import { copyToBlob, deleteBlobs, deletePrefix, getBlob, keyFromPublicUrl, putBlob } from "./media";
import { ACCESSORIES, OUTFIT_PRESETS, outfitRefusal } from "./outfit-presets";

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

/** Cria um visual a partir de uma imagem gerada: cria o avatar na Anam e guarda a foto e o vídeo parado no R2. */
async function createOutfit(creator: Creator, input: { name: string; frame: Blob }): Promise<CreatorOutfit> {
  if (creator.demo) throw new OutfitError("Avatares de demonstração não ganham visuais novos.", 403);
  if (creator.consentStatus !== "accepted" || !creator.licenseActive) {
    throw new OutfitError("O avatar precisa da licença ativa para ganhar um visual novo.", 409);
  }
  if (!anamConfigured()) throw new OutfitError("O avatar realista não está configurado.", 503);
  const name = input.name.trim().slice(0, 40) || "Visual novo";
  const { frame } = input;
  if (frame.type !== "image/jpeg" || frame.size === 0 || frame.size > MAX_FRAME_BYTES) {
    throw new OutfitError("A imagem gerada não veio certa. Gere as roupas de novo.");
  }
  if ((await listOutfits(creator.id)).length >= MAX_OUTFITS) {
    throw new OutfitError(`Você já tem ${MAX_OUTFITS} visuais. Apague um para criar outro.`, 409);
  }

  try {
    await takeQuota("outfit");
  } catch (err) {
    if (err instanceof QuotaError) throw new OutfitError(err.message, 429);
    throw err;
  }

  const id = newId();
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  const frameKey = await putBlob(`outfits/${creator.id}/${id}-quadro.jpg`, frame, "image/jpeg");
  let avatar;
  try {
    avatar = await createAvatarFromPhoto({ displayName: `${creator.name} · ${name}`, photo: frame });
  } catch (err) {
    // Nenhum avatar foi criado: a unidade do dia volta.
    await refundQuota("outfit").catch(() => undefined);
    await deleteBlobs([frameKey]);
    console.error(JSON.stringify({ event: "outfit.avatar_failed", creatorId: creator.id, error: String(err) }));
    throw new OutfitError(
      err instanceof AnamError && err.status === 429
        ? "A Anam não está criando avatares novos agora (limite do plano). Tente mais tarde."
        : err instanceof AnamError && err.status && err.status < 500
          ? "Esta opção não serviu para o avatar. Escolha outra ou gere de novo."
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
  // A licença pode ter sido revogada enquanto a Anam criava o avatar. A revogação desliga a
  // licença antes de listar os visuais: conferir de novo depois do insert fecha a janela.
  if (!(await stillLicensed(creator.id))) return discardOutfit(row);
  await db.insert(creatorOutfits).values(row);
  if (!(await stillLicensed(creator.id))) return discardOutfit(row);
  return row;
}

/** A licença do criador continua ativa, lida agora do banco. */
async function stillLicensed(creatorId: string): Promise<boolean> {
  const [c] = await db
    .select({ consentStatus: creators.consentStatus, licenseActive: creators.licenseActive })
    .from(creators)
    .where(eq(creators.id, creatorId));
  return c?.consentStatus === "accepted" && c.licenseActive;
}

/** Desfaz um visual criado durante uma revogação ou pausa: Anam, R2 e banco. */
async function discardOutfit(row: CreatorOutfit): Promise<never> {
  await eraseOutfit(row);
  throw new OutfitError("O avatar precisa da licença ativa para ganhar um visual novo.", 409);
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

/**
 * Instrução para o FLUX.2: a mesma pessoa e o mesmo enquadramento; muda só a
 * roupa (se pedida) e tira os acessórios (se pedidos).
 */
function outfitPrompt(input: { clothing: string | null; remove: string[] }): string {
  const keep = input.clothing
    ? "Keep the exact same person: same face, facial features, skin tone, hair, beard, expression, head position and framing. "
    : "Keep the exact same person: same face, facial features, skin tone, hair, beard, expression, head position, framing and the same clothing. ";
  const change = input.clothing ? `Change only the clothing to: ${input.clothing}. ` : "";
  const remove = input.remove.length
    ? `${input.clothing ? "Also remove" : "Remove"} completely: ${input.remove.join("; ")}. Where they were, show the natural ears, hair and skin consistent with the person. `
    : "";
  return (
    keep +
    change +
    remove +
    "Fully clothed, appropriate for a professional video. Photorealistic front-facing head-and-shoulders portrait, soft even lighting, plain light gray background."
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
export async function generateOutfitDrafts(
  creator: Creator,
  input: { presetId?: string; description?: string; remove?: string[]; baseOutfitId?: string | null },
): Promise<OutfitDraft[]> {
  if (creator.demo) throw new OutfitError("Avatares de demonstração não ganham visuais novos.", 403);
  if (creator.consentStatus !== "accepted" || !creator.licenseActive) {
    throw new OutfitError("O avatar precisa da licença ativa para ganhar um visual novo.", 409);
  }
  const preset = OUTFIT_PRESETS.find((p) => p.id === input.presetId);
  const description = (input.description ?? "").trim();
  const remove = ACCESSORIES.filter((a) => input.remove?.includes(a.id)).map((a) => a.prompt);
  if (!preset && description) {
    const refused = outfitRefusal(description);
    if (refused) throw new OutfitError(refused);
  }
  const clothing = preset ? preset.prompt : description || null;
  if (!clothing && !remove.length) throw new OutfitError("Escolha uma roupa ou um acessório para tirar.");
  // A base: o quadro do consentimento, ou a imagem de um visual já criado (também nascida dele).
  let reference: Blob | null;
  if (input.baseOutfitId) {
    const base = await getOutfit(creator.id, input.baseOutfitId);
    if (!base?.frameKey) throw new OutfitError("Este visual não existe mais.", 404);
    reference = await getBlob(base.frameKey);
  } else {
    reference = await consentFrame(creator.id);
  }
  if (!reference) throw new OutfitError("Não achamos a foto de base para gerar o visual.", 409);
  try {
    await takeQuota("image");
  } catch (err) {
    if (err instanceof QuotaError) throw new OutfitError(err.message, 429);
    throw err;
  }
  await deletePrefix(draftPrefix(creator.id));
  const prompt = outfitPrompt({ clothing, remove });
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

/** Cria o visual com a opção que a pessoa escolheu. */
export async function createOutfitFromDraft(creator: Creator, input: { draftId: string; name: string }): Promise<CreatorOutfit> {
  if (!/^[\w-]{6,40}$/.test(input.draftId)) throw new OutfitError("Opção inválida.");
  const frame = await getBlob(`${draftPrefix(creator.id)}${input.draftId}.jpg`);
  if (!frame) throw new OutfitError("Esta opção expirou. Gere as roupas de novo.", 410);
  const outfit = await createOutfit(creator, { name: input.name, frame: new Blob([await frame.arrayBuffer()], { type: "image/jpeg" }) });
  await deletePrefix(draftPrefix(creator.id));
  return outfit;
}
