import { eq } from "drizzle-orm";
import { db } from "@/db";
import { creators, type Creator } from "@/db/schema";
import { AnamError, anamConfigured, createAvatarFromPhoto, deleteAvatar } from "./anam";
import { dataUri, falConfigured, falPoll, falSubmit, type FalJob } from "./fal";
import { refundQuota, takeQuota } from "./guard";
import { copyToBlob, deleteBlobs, getBlob, keyFromPublicUrl } from "./media";

/**
 * Visual novo do avatar: o criador escolhe um fundo e uma roupa prontos, a fal
 * edita a foto do rosto (o mesmo modelo da cena de corpo inteiro), o criador vê
 * a prévia e, se aprovar, a foto vira um avatar novo na Anam com a mesma voz.
 * O rosto é dele, com o consentimento já aceito: a edição só troca fundo e roupa.
 */

export const LOOK_MODEL = "fal-ai/nano-banana-pro/edit";

export const LOOK_BACKGROUNDS = {
  manter: { label: "Manter o fundo", prompt: null },
  estudio: { label: "Estúdio", prompt: "a clean professional photo studio with a soft light gray seamless backdrop" },
  sala: { label: "Sala de estar", prompt: "a bright modern living room, softly out of focus behind the person" },
  loja: { label: "Loja", prompt: "a stylish small retail shop with shelves of products, softly out of focus" },
  escritorio: { label: "Escritório", prompt: "a modern office with plants and warm light, softly out of focus" },
  lisa: { label: "Cor lisa", prompt: "a plain solid soft beige background" },
} as const;
export type LookBackground = keyof typeof LOOK_BACKGROUNDS;

export const LOOK_OUTFITS = {
  manter: { label: "Manter a roupa", prompt: null },
  camiseta: { label: "Camiseta lisa", prompt: "a plain crew-neck t-shirt in a neutral color" },
  camisa: { label: "Camisa social", prompt: "a well-fitted button-up dress shirt" },
  blazer: { label: "Blazer", prompt: "a tailored blazer over a plain shirt" },
  moletom: { label: "Moletom", prompt: "a plain hoodie" },
  polo: { label: "Camisa polo", prompt: "a plain polo shirt" },
} as const;
export type LookOutfit = keyof typeof LOOK_OUTFITS;

export const isLookBackground = (v: string): v is LookBackground => v in LOOK_BACKGROUNDS;
export const isLookOutfit = (v: string): v is LookOutfit => v in LOOK_OUTFITS;

export class LookError extends Error {}

/** O maior arquivo de foto que a Anam aceita para criar um avatar (4,5 MB), com folga. */
const ANAM_PHOTO_MAX_BYTES = 4_400_000;

/** O pedido para a edição: só fundo e roupa mudam; rosto, cabelo e enquadramento ficam. */
export function lookPrompt(background: LookBackground, outfit: LookOutfit): string {
  const changes = [
    LOOK_OUTFITS[outfit].prompt && `Change only the clothing to ${LOOK_OUTFITS[outfit].prompt}.`,
    LOOK_BACKGROUNDS[background].prompt && `Change only the background to ${LOOK_BACKGROUNDS[background].prompt}.`,
  ].filter(Boolean);
  return [
    "Edit this photo of a real person.",
    ...changes,
    "Keep the face, identity, facial features, skin tone, hair, expression, head position and framing exactly the same.",
    "Head and shoulders, looking straight at the camera, mouth closed, soft even front lighting, sharp focus, photorealistic.",
    "Do not add text, logos or other people.",
  ].join(" ");
}

/** Dá para fazer um visual novo? Precisa da fal, da Anam e de um rosto realista pronto. */
export function lookAvailable(creator: Pick<Creator, "anamAvatarId" | "consentStatus" | "demo">): string | null {
  if (creator.demo) return "Avatar de demonstração: o visual não muda.";
  if (creator.consentStatus !== "accepted" || !creator.anamAvatarId) return "Primeiro termine o vídeo de consentimento.";
  if (!falConfigured()) return "A troca de visual não está configurada neste site (falta a chave da fal).";
  if (!anamConfigured()) return "O rosto realista não está configurado neste site.";
  return null;
}

/** Põe a prévia na fila da fal. Lança LookError ou QuotaError. */
export async function startLook(creator: Creator, background: LookBackground, outfit: LookOutfit): Promise<void> {
  const blocked = lookAvailable(creator);
  if (blocked) throw new LookError(blocked);
  if (background === "manter" && outfit === "manter") throw new LookError("Escolha um fundo ou uma roupa para mudar.");
  const key = keyFromPublicUrl(creator.imageUrl);
  const photo = key ? await getBlob(key) : null;
  if (!photo) throw new LookError("Não achamos a foto do seu avatar. Refaça o rosto e tente de novo.");
  await takeQuota("look");
  const requestId = await falSubmit(LOOK_MODEL, {
    prompt: lookPrompt(background, outfit),
    image_urls: [await dataUri(photo)],
    aspect_ratio: "1:1",
    resolution: "2K",
    // JPEG: um PNG 2K passa de 6 MB, e a Anam só aceita foto de até 4,5 MB.
    output_format: "jpeg",
    num_images: 1,
  });
  const old = creator.lookPreviewUrl;
  await db.update(creators).set({ lookJobId: requestId, lookPreviewUrl: null }).where(eq(creators.id, creator.id));
  await deleteBlobs([keyFromPublicUrl(old)]);
}

/** Confere a prévia na fal; pronta, copia para o R2. Devolve uma mensagem se falhou. */
export async function syncLook(creator: Pick<Creator, "id" | "lookJobId">): Promise<string | null> {
  if (!creator.lookJobId) return null;
  const job: FalJob<{ images?: { url?: string }[] }> = await falPoll(LOOK_MODEL, creator.lookJobId);
  if (job.kind === "wait") return null;
  const url = job.kind === "done" ? job.output?.images?.[0]?.url : null;
  if (!url) {
    console.error(JSON.stringify({ event: "look.failed", creatorId: creator.id, reason: job.kind === "failed" ? job.reason : "sem imagem" }));
    await db.update(creators).set({ lookJobId: null }).where(eq(creators.id, creator.id));
    return "A prévia não saiu. Tente de novo.";
  }
  const saved = await copyToBlob(`looks/${creator.id}-${creator.lookJobId.slice(0, 12)}.jpg`, url);
  if (saved) await db.update(creators).set({ lookJobId: null, lookPreviewUrl: saved }).where(eq(creators.id, creator.id));
  return null;
}

/**
 * Usa a prévia: um avatar novo na Anam a partir dela, com a mesma voz. O avatar
 * antigo sai da Anam e do R2 depois que o novo ficou gravado.
 */
export async function applyLook(creator: Creator): Promise<void> {
  const key = keyFromPublicUrl(creator.lookPreviewUrl);
  const photo = key ? await getBlob(key) : null;
  if (!photo) throw new LookError("A prévia não está mais aqui. Gere outra.");
  if (photo.size > ANAM_PHOTO_MAX_BYTES) {
    throw new LookError("Esta prévia ficou grande demais para o avatar. Descarte e gere outra (sai menor agora).");
  }
  await takeQuota("avatar");
  let avatar: Awaited<ReturnType<typeof createAvatarFromPhoto>>;
  try {
    avatar = await createAvatarFromPhoto({ displayName: creator.name, photo, imageProcessing: "auto" });
  } catch (err) {
    // A Anam não criou nada: o limite de avatares do dia volta.
    await refundQuota("avatar").catch(() => {});
    console.error(JSON.stringify({ event: "look.apply_failed", creatorId: creator.id, error: String(err) }));
    if (err instanceof AnamError && err.status === 422) {
      throw new LookError("A Anam não aceitou esta foto (precisa de um rosto só, nítido). Gere outra prévia.");
    }
    if (err instanceof AnamError && err.status === 429) {
      throw new LookError("Muitos avatares sendo criados agora. Tente de novo em alguns minutos.");
    }
    throw err;
  }
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  const image = avatar.portraitImageUrl ?? avatar.imageUrl;
  const [portraitUrl, idleUrl] = await Promise.all([
    image ? copyToBlob(`avatars/${slug}-${avatar.id}.jpg`, image) : null,
    avatar.idleVideoUrl ? copyToBlob(`avatars/${slug}-${avatar.id}-idle.mp4`, avatar.idleVideoUrl) : null,
  ]);
  await db
    .update(creators)
    .set({
      anamAvatarId: avatar.id,
      imageUrl: portraitUrl ?? creator.lookPreviewUrl ?? creator.imageUrl,
      previewVideoUrl: idleUrl ?? creator.previewVideoUrl,
      lookPreviewUrl: null,
      lookJobId: null,
    })
    .where(eq(creators.id, creator.id));
  if (creator.anamAvatarId && creator.anamAvatarId !== avatar.id) {
    await deleteAvatar(creator.anamAvatarId).catch((err) =>
      console.error(JSON.stringify({ event: "look.old_avatar_delete_failed", creatorId: creator.id, error: String(err) })),
    );
  }
  await deleteBlobs([
    portraitUrl ? keyFromPublicUrl(creator.imageUrl) : null,
    idleUrl ? keyFromPublicUrl(creator.previewVideoUrl) : null,
    portraitUrl ? key : null,
  ]);
}

/** Descarta a prévia (e o trabalho na fila, se ainda não voltou). */
export async function discardLook(creator: Pick<Creator, "id" | "lookPreviewUrl">): Promise<void> {
  await db.update(creators).set({ lookJobId: null, lookPreviewUrl: null }).where(eq(creators.id, creator.id));
  await deleteBlobs([keyFromPublicUrl(creator.lookPreviewUrl)]);
}
