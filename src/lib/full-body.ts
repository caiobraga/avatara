/**
 * Vídeo de corpo inteiro com o produto na mão (pedido `format = "full_body"`),
 * pela fal (lib/fal.ts). Três passos:
 * 1. Cena: depois do Pix, um modelo de edição de imagem junta o rosto do avatar,
 *    a foto do corpo (do fim do vídeo de consentimento) e a foto do produto numa
 *    foto 9:16 do criador segurando o produto. O modelo pode mexer um pouco no
 *    rosto: por isso o criador aprova a cena junto com o roteiro.
 * 2. Voz: a fala do roteiro numa voz pt-BR pronta da MiniMax (uma por gênero, do
 *    ambiente). Sem voz clonada: a MiniMax não apaga uma voz clonada quando o
 *    criador revoga a licença.
 * 3. Vídeo: o modelo do provedor do pedido (`orders.provider`, lib/providers.ts)
 *    anima a cena com a voz: OmniHuman 1.5 (corpo, mãos e gestos naturais) ou
 *    Kling AI Avatar v2 Pro (mais barato, gestos mais simples). O MP4 segue
 *    o caminho do vídeo renderizado (lib/render.ts): R2 sem selo, e a página do
 *    pedido põe o selo.
 * Só no servidor.
 */

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { orders, type AvatarProvider, type Creator } from "@/db/schema";
import { dataUri, falConfigured, falPoll, falRun, falSubmit, type FalJob } from "./fal";
import { takeQuota } from "./guard";
import { blobSize, copyToBlob, getBlob, keyFromPublicUrl } from "./media";

export const SCENE_MODEL = "fal-ai/nano-banana-pro/edit";
export const VOICE_MODEL = "fal-ai/minimax/speech-02-hd";

/** Os provedores de corpo inteiro: animam a cena na fal. */
export type FullBodyProvider = Exclude<AvatarProvider, "anam" | "sync">;

/**
 * O modelo de vídeo de cada provedor na fal, pela fila (como a cena).
 * Kling: https://fal.ai/models/fal-ai/kling-video/ai-avatar/v2/pro (o Pro: rosto mais fiel que o
 * Standard, com as mesmas entradas)
 * (`image_url`, `audio_url`, `prompt`; devolve `video.url`, com a duração do áudio).
 */
export const VIDEO_MODELS: Record<FullBodyProvider, string> = {
  omnihuman: "fal-ai/bytedance/omnihuman/v1.5",
  kling: "fal-ai/kling-video/ai-avatar/v2/pro",
};

/**
 * O provedor que anima um pedido de corpo inteiro. Pedidos de antes da escolha
 * de provedor ficaram com "anam" no banco: esses são do OmniHuman.
 */
export function videoProvider(order: { provider?: AvatarProvider | null }): FullBodyProvider {
  return order.provider === "kling" ? "kling" : "omnihuman";
}

/**
 * Teto da fala: o OmniHuman aceita até 30 s de áudio em 1080p e até 60 s em
 * 720p. O Kling aceita mais (até 5 min na doc da Kling), mas o roteiro de um
 * vídeo de produto cabe em 1 minuto: o mesmo teto vale para os dois.
 */
export const FULL_BODY_MAX_SECONDS = 59;
const HD_MAX_SECONDS = 29;

/** Teto da imagem que o OmniHuman aceita na fal (5 MiB; acima, 422 file_too_large). */
export const VIDEO_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** A cena guardada no R2 passa do teto do vídeo? (false se não é nossa ou não dá para ler). */
export async function sceneTooBig(sceneImageUrl: string | null): Promise<boolean> {
  const key = keyFromPublicUrl(sceneImageUrl);
  const size = key ? await blobSize(key) : null;
  return size != null && size > VIDEO_IMAGE_MAX_BYTES;
}

/** Teto da foto do produto que a loja manda. */
export const PRODUCT_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
export const PRODUCT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/**
 * A voz pronta da MiniMax para o gênero do avatar. "Wise_Woman" é a única que a
 * doc da fal mostra; a masculina só existe se FAL_VOICE_M estiver configurada
 * (escolha de ouvido no Playground da fal).
 */
export function fullBodyVoice(gender: "F" | "M"): string | null {
  const env = gender === "M" ? process.env.FAL_VOICE_M : process.env.FAL_VOICE_F;
  return env?.trim() || (gender === "F" ? "Wise_Woman" : null);
}

/** A voz dos vídeos: o clone do criador (lib/voice.ts), ou a padrão do gênero. */
export function creatorVoice(c: Pick<Creator, "liveAvatar"> & { falVoiceId?: string | null }): string | null {
  return c.falVoiceId || fullBodyVoice(c.liveAvatar?.gender ?? "F");
}

/** O avatar pode fazer vídeo de corpo inteiro? (fal configurada, foto do corpo, uma voz). */
export function fullBodyReady(
  c: Pick<Creator, "bodyPhotoKey" | "consentStatus" | "licenseActive" | "liveAvatar"> & { falVoiceId?: string | null },
): boolean {
  return (
    falConfigured() &&
    Boolean(c.bodyPhotoKey) &&
    c.consentStatus === "accepted" &&
    c.licenseActive &&
    creatorVoice(c) !== null
  );
}

/** O pedido de cena: as três fotos, nesta ordem, e o que fazer com elas. */
export function scenePrompt(productName: string): string {
  const product = productName.replace(/[\r\n"]+/g, " ").trim().slice(0, 80);
  return [
    "Image 1 is a close-up of a person's face. Image 2 is the same person from the hips up. Image 3 is a product",
    product ? ` ("${product}")` : "",
    ". Create one photorealistic vertical photo of this exact person: keep the face, skin tone, hair, body and clothes",
    " from images 1 and 2 unchanged. The person stands in a bright, simple home setting, holding the product from",
    " image 3 naturally in one hand at chest height, label facing the camera, the product at its real size. Show the",
    " person from the hips up with both hands visible, looking at the camera, relaxed, mouth closed. Soft natural",
    " light, smartphone video look. No text, no logos other than the product's own, no watermark.",
  ].join("");
}

/** Uma imagem nossa do R2 como data URI; uma URL de fora vai como está. */
async function imageInput(urlOrKey: { key?: string | null; url?: string | null }): Promise<string | null> {
  const key = urlOrKey.key ?? keyFromPublicUrl(urlOrKey.url);
  if (key) {
    const blob = await getBlob(key);
    return blob ? dataUri(blob) : null;
  }
  return urlOrKey.url ?? null;
}

type SceneOrder = {
  id: string;
  status: string;
  format: string;
  productName: string;
  productImageKey: string | null;
  creator: Pick<Creator, "imageUrl" | "bodyPhotoKey" | "videoPhotoKey">;
};

/**
 * Põe a cena na fila da fal. Devolve false quando falta alguma foto. Sem cota,
 * lança QuotaError. Chamada depois do Pix e no "Gerar outra cena" do criador.
 */
export async function startScene(order: SceneOrder, ipKey: string | null = null): Promise<boolean> {
  if (order.format !== "full_body" || order.status !== "awaiting_creator") return false;
  const [face, body, product] = await Promise.all([
    // O rosto: a "Foto para os vídeos" (nítida, real), senão o retrato do avatar.
    imageInput({ key: order.creator.videoPhotoKey, url: order.creator.imageUrl }),
    imageInput({ key: order.creator.bodyPhotoKey }),
    imageInput({ key: order.productImageKey }),
  ]);
  if (!face || !body || !product) return false;
  await takeQuota("fullBodyScene", ipKey);
  const requestId = await falSubmit(SCENE_MODEL, {
    prompt: scenePrompt(order.productName),
    image_urls: [face, body, product],
    aspect_ratio: "9:16",
    resolution: "2K",
    // JPEG: o PNG 2K passa de 5 MB, e o OmniHuman recusa imagem maior (file_too_large).
    output_format: "jpeg",
    num_images: 1,
  });
  await db
    .update(orders)
    .set({ sceneJobId: requestId, sceneImageUrl: null, statusReason: null })
    .where(and(eq(orders.id, order.id), eq(orders.status, "awaiting_creator")));
  return true;
}

/** A URL da primeira imagem do resultado da cena, ou null. */
export function sceneUrl(output: unknown): string | null {
  const images = (output as { images?: { url?: string }[] } | null)?.images;
  return images?.[0]?.url ?? null;
}

/** Confere a cena na fal; pronta, copia para o R2. Falhou, o criador pode pedir outra. */
export async function syncScene(orderId: string, sceneJobId: string): Promise<void> {
  const job: FalJob<unknown> = await falPoll(SCENE_MODEL, sceneJobId);
  if (job.kind === "wait") return;
  const same = and(eq(orders.id, orderId), eq(orders.sceneJobId, sceneJobId));
  const url = job.kind === "done" ? sceneUrl(job.output) : null;
  if (!url) {
    console.error(JSON.stringify({ event: "full_body.scene_failed", orderId, reason: job.kind === "failed" ? job.reason : "sem imagem" }));
    await db
      .update(orders)
      .set({ sceneJobId: null, statusReason: "A cena com o produto não saiu. O criador pode pedir outra." })
      .where(same);
    return;
  }
  const ext = /\.png(\?|$)/i.test(url) ? "png" : "jpg";
  const saved = await copyToBlob(`scenes/${orderId}-${sceneJobId.slice(0, 12)}.${ext}`, url);
  // Sem a cópia, tenta de novo na próxima consulta.
  if (saved) await db.update(orders).set({ sceneImageUrl: saved }).where(same);
}

/** 1080p cabe até 30 s de fala; até 60 s, 720p. Mais que isso, o OmniHuman não aceita. */
export function videoResolution(durationMs: number): "1080p" | "720p" | null {
  const s = durationMs / 1000;
  if (s <= HD_MAX_SECONDS) return "1080p";
  if (s <= FULL_BODY_MAX_SECONDS) return "720p";
  return null;
}

export class FullBodyError extends Error {}

/**
 * O pedido de vídeo para o modelo do provedor (o OmniHuman escolhe a resolução pela duração).
 * Sem a duração da voz (`null`), vai 720p: 1080p com mais de 30 s de áudio a fal recusa.
 */
export function videoInput(
  provider: FullBodyProvider,
  input: { sceneImageUrl: string; audioUrl: string; durationMs: number | null; prompt?: string },
): Record<string, unknown> {
  const resolution = input.durationMs == null ? "720p" : videoResolution(input.durationMs);
  if (!resolution) throw new FullBodyError("A fala passou de 1 minuto: encurte o roteiro.");
  const prompt =
    input.prompt ?? "The person presents the product in their hand to the camera, with natural hand gestures, friendly and calm.";
  const base = { image_url: input.sceneImageUrl, audio_url: input.audioUrl, prompt };
  // O Kling não tem resolução: o vídeo sai com a duração do áudio.
  return provider === "kling" ? base : { ...base, resolution };
}

/**
 * Gera a voz (chamada direta, segundos) e põe o vídeo do provedor na fila.
 * Devolve o id do pedido na fal.
 */
export async function startFullBodyVideo(input: {
  orderId: string;
  provider: FullBodyProvider;
  fala: string;
  sceneImageUrl: string;
  gender: "F" | "M";
  /** A voz clonada do criador; sem ela, a padrão do gênero. */
  voiceId?: string | null;
}): Promise<string> {
  const voiceId = input.voiceId || fullBodyVoice(input.gender);
  if (!voiceId) throw new FullBodyError("Sem voz configurada para este avatar.");
  const voice = await falRun<{ audio?: { url?: string }; duration_ms?: number }>(VOICE_MODEL, {
    text: input.fala.slice(0, 5000),
    voice_setting: { voice_id: voiceId, speed: 1.05 },
    audio_setting: { format: "mp3" },
    language_boost: "Portuguese",
    output_format: "url",
  });
  const audioUrl = voice.audio?.url;
  if (!audioUrl) throw new FullBodyError("A voz não veio.");
  // Sem duração na resposta, não presumimos uma fala curta (0 s pedia 1080p).
  const durationMs = Number(voice.duration_ms) > 0 ? Number(voice.duration_ms) : null;
  if (durationMs == null) console.warn(JSON.stringify({ event: "full_body.voice_without_duration", orderId: input.orderId }));
  return falSubmit(VIDEO_MODELS[input.provider], videoInput(input.provider, { sceneImageUrl: input.sceneImageUrl, audioUrl, durationMs }));
}

/** O MP4 do OmniHuman ou do Kling, quando pronto (os dois devolvem `video.url`). */
export function videoUrl(output: unknown): string | null {
  return (output as { video?: { url?: string } } | null)?.video?.url ?? null;
}
