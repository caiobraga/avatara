/**
 * Vídeo próprio (pedido `format = "own_video"`, provedor "sync", só no uso
 * próprio): o criador manda um vídeo que ele mesmo gravou (câmera ou tela com o
 * rosto aparecendo) e escreve a fala nova. Pela fal (lib/fal.ts):
 * 1. Voz: a MiniMax clona a voz de um trecho do áudio do vídeo (o navegador tira
 *    o WAV), pela fila. Um clone por pedido, usado uma vez: a MiniMax apaga um
 *    clone que fica 7 dias sem uso. Sem o trecho, vale a voz padrão do avatar.
 * 2. Fala: a fala nova nessa voz (MiniMax Speech-02 HD).
 * 3. Boca: a Sync Labs (lipsync-2) troca o movimento da boca do vídeo pela fala
 *    nova. Se a fala é mais longa que o vídeo, o vídeo vai e volta ("bounce").
 * O MP4 segue o caminho do vídeo renderizado (lib/render.ts): R2 sem selo, e a
 * página do pedido põe o selo. Os arquivos que o criador mandou saem do R2
 * quando o vídeo fica pronto. Só no servidor.
 */

import type { Creator } from "@/db/schema";
import { falConfigured, falRun, falSubmit } from "./fal";
import { creatorVoice, VOICE_MODEL } from "./full-body";
import { publicUrl } from "./media";

export const LIPSYNC_MODEL = "fal-ai/sync-lipsync/v2";
export const CLONE_MODEL = "fal-ai/minimax/voice-clone";

/** O Worker recebe até 100 MB por pedido: o vídeo fica abaixo disso. */
export const OWN_VIDEO_MAX_BYTES = 95 * 1024 * 1024;
/** O trecho para clonar a voz (WAV mono): 60 s a 22 kHz dão ~2,6 MB. */
export const OWN_AUDIO_MAX_BYTES = 8 * 1024 * 1024;
export const OWN_VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
/** Até 3 minutos de vídeo: o navegador confere antes de mandar. */
export const OWN_VIDEO_MAX_SECONDS = 180;

export class OwnVideoError extends Error {}

/** As chaves no R2 dos arquivos de um criador: o pedido só aceita chaves com este começo. */
export function ownVideoPrefix(creatorId: string): string {
  return `own-videos/${creatorId}-`;
}

/** A extensão do arquivo pelo tipo (o R2 guarda o tipo; a extensão ajuda a fal). */
export function ownVideoExt(type: string): string {
  return type === "video/quicktime" ? "mov" : type === "video/webm" ? "webm" : "mp4";
}

/** O criador pode pedir um vídeo próprio? A fal configurada, a licença ativa e o consentimento aceito. */
export function ownVideoReady(c: Pick<Creator, "consentStatus" | "licenseActive">): boolean {
  return falConfigured() && c.consentStatus === "accepted" && c.licenseActive;
}

/** A voz pronta do avatar: o clone salvo do criador (lib/voice.ts) ou a padrão do gênero; null sem nenhuma. */
export function ownVideoStockVoice(c: Pick<Creator, "liveAvatar"> & { falVoiceId?: string | null }): string | null {
  return creatorVoice(c);
}

/** URL pública de um arquivo nosso no R2 (a fal lê por URL); lança sem R2. */
function fileUrl(key: string): string {
  const url = publicUrl(key);
  if (!url) throw new OwnVideoError("O armazenamento de arquivos não está configurado.");
  return url;
}

/** Põe o clone da voz na fila da fal. Devolve o id do pedido na fal. */
export async function startVoiceClone(audioKey: string): Promise<string> {
  return falSubmit(CLONE_MODEL, {
    audio_url: fileUrl(audioKey),
    noise_reduction: true,
    need_volume_normalization: true,
    model: "speech-02-hd",
  });
}

/** O id da voz clonada no resultado da fal, ou null. */
export function clonedVoiceId(output: unknown): string | null {
  const id = (output as { custom_voice_id?: unknown } | null)?.custom_voice_id;
  return typeof id === "string" && id ? id : null;
}

/** Gera a fala na voz escolhida e põe a sincronia da boca na fila. Devolve o id do pedido na fal. */
export async function startLipsync(input: { fala: string; voiceId: string; videoKey: string }): Promise<string> {
  const voice = await falRun<{ audio?: { url?: string } }>(VOICE_MODEL, {
    text: input.fala.slice(0, 5000),
    voice_setting: { voice_id: input.voiceId, speed: 1 },
    audio_setting: { format: "mp3" },
    language_boost: "Portuguese",
    output_format: "url",
  });
  const audioUrl = voice.audio?.url;
  if (!audioUrl) throw new OwnVideoError("A fala na sua voz não saiu.");
  return falSubmit(LIPSYNC_MODEL, {
    video_url: fileUrl(input.videoKey),
    audio_url: audioUrl,
    model: "lipsync-2",
    sync_mode: "bounce",
  });
}
