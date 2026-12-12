import { eq } from "drizzle-orm";
import { db } from "@/db";
import { creators, type Creator } from "@/db/schema";
import { AnamError, anamConfigured, createClonedVoice, deleteVoice } from "./anam";
import { falConfigured, falRun } from "./fal";
import { VOICE_MODEL } from "./full-body";
import { newId } from "./ids";
import { copyToBlob, deleteBlobs, keyFromPublicUrl, publicUrl, putBlob } from "./media";

/**
 * A voz do próprio criador. Ele grava (ou tira do vídeo de consentimento) uns
 * 15 a 60 segundos de fala; o navegador converte em WAV e manda para
 * /api/voice, que clona nos dois lugares, cada um por si:
 * - na Anam (a voz da live): anamVoiceId passa a ser o clone, e
 *   anamStockVoiceId guarda a voz padrão, para "Voltar à voz padrão";
 * - na MiniMax pela fal (a voz dos vídeos de corpo inteiro e do vídeo próprio):
 *   falVoiceId. A MiniMax apaga um clone que não fala em 7 dias, então a prévia
 *   (uma frase curta, guardada no R2) já sai na voz nova.
 * A amostra sai do R2 assim que os dois terminam.
 */

export const CLONE_MODEL = "fal-ai/minimax/voice-clone";
export const VOICE_SAMPLE_MIN_SECONDS = 12;
export const VOICE_SAMPLE_MAX_SECONDS = 60;
/** 60 s de WAV mono a 22.050 Hz dá 2,6 MB: cabe no envio direto da Anam (4,5 MB). */
export const VOICE_SAMPLE_MAX_BYTES = 4 * 1024 * 1024;
const PREVIEW_TEXT = "Oi, gente! Essa é a minha voz no Avatara. Bora conhecer o produto de hoje?";

export type CloneOutcome = { ok: true } | { ok: false; reason: string };
export interface VoiceResult {
  live: CloneOutcome;
  videos: CloneOutcome;
}

/** O clone está em uso na live? */
export const hasLiveClone = (c: Pick<Creator, "anamStockVoiceId">) => Boolean(c.anamStockVoiceId);

/**
 * A voz da live depois de um rosto novo ou de trocar o gênero: com o clone em
 * uso, ele fica, e a padrão nova vai para anamStockVoiceId.
 */
export function liveVoiceAfter(
  c: Pick<Creator, "anamVoiceId" | "anamStockVoiceId">,
  stockVoiceId: string | null,
): Pick<Creator, "anamVoiceId" | "anamStockVoiceId"> {
  return c.anamStockVoiceId
    ? { anamVoiceId: c.anamVoiceId, anamStockVoiceId: stockVoiceId ?? c.anamStockVoiceId }
    : { anamVoiceId: stockVoiceId, anamStockVoiceId: null };
}

function liveFailure(err: unknown): string {
  if (err instanceof AnamError && err.status === 403) {
    return "O plano da Anam não permite clonar voz. A live continua com a voz padrão.";
  }
  if (err instanceof AnamError && err.status === 422) {
    return "A Anam não aceitou a amostra (curta, baixa ou com ruído). Grave de novo, falando mais perto do microfone.";
  }
  return "A Anam não clonou a voz agora. A live continua com a voz padrão; tente de novo mais tarde.";
}

function videoFailure(err: unknown): string {
  const text = String(err);
  if (/balance|locked|402|403/i.test(text)) {
    return "O serviço de voz dos vídeos está sem crédito. Os vídeos continuam com a voz padrão.";
  }
  return "Não deu para clonar a voz dos vídeos agora. Eles continuam com a voz padrão; tente de novo mais tarde.";
}

async function cloneLive(c: Creator, wav: Blob): Promise<string> {
  return createClonedVoice({ name: `avatara-${c.handle}-${newId()}`.slice(0, 60), audio: wav, language: "pt" });
}

/** Clona na MiniMax e já fala a prévia (o que mantém o clone vivo). Devolve o id e a URL da prévia. */
async function cloneVideos(sampleKey: string): Promise<{ voiceId: string; previewUrl: string | null }> {
  const url = publicUrl(sampleKey);
  if (!url) throw new Error("storage not configured");
  const out = await falRun<{ custom_voice_id?: string }>(
    CLONE_MODEL,
    { audio_url: url, noise_reduction: true, need_volume_normalization: true, model: "speech-02-hd" },
    120_000,
  );
  const voiceId = out.custom_voice_id;
  if (!voiceId) throw new Error("clone without id");
  const speech = await falRun<{ audio?: { url?: string } }>(VOICE_MODEL, {
    text: PREVIEW_TEXT,
    voice_setting: { voice_id: voiceId, speed: 1 },
    audio_setting: { format: "mp3" },
    language_boost: "Portuguese",
    output_format: "url",
  });
  const previewUrl = speech.audio?.url ? await copyToBlob(`voices/preview-${newId()}.mp3`, speech.audio.url) : null;
  return { voiceId, previewUrl };
}

/** Clona a voz do criador a partir da amostra WAV, na live e nos vídeos. */
export async function cloneCreatorVoice(c: Creator, wav: Blob): Promise<VoiceResult> {
  const sampleKey = `voices/sample-${c.id}-${newId()}.wav`;
  const stored = falConfigured() ? await putBlob(sampleKey, wav, "audio/wav") : null;
  const [live, videos] = await Promise.allSettled([
    anamConfigured() ? cloneLive(c, wav) : Promise.reject(new Error("anam not configured")),
    stored ? cloneVideos(sampleKey) : Promise.reject(new Error("fal not configured")),
  ]);
  await deleteBlobs([sampleKey]);

  const patch: Partial<Creator> = {};
  if (live.status === "fulfilled") {
    const oldClone = c.anamStockVoiceId ? c.anamVoiceId : null;
    Object.assign(patch, { anamStockVoiceId: c.anamStockVoiceId ?? c.anamVoiceId, anamVoiceId: live.value });
    if (oldClone) await deleteVoice(oldClone).catch(() => {});
  } else {
    console.error(JSON.stringify({ event: "voice.live_clone_failed", creatorId: c.id, error: String(live.reason) }));
  }
  if (videos.status === "fulfilled") {
    const oldPreview = keyFromPublicUrl(c.voicePreviewUrl);
    Object.assign(patch, { falVoiceId: videos.value.voiceId, voicePreviewUrl: videos.value.previewUrl });
    if (oldPreview) await deleteBlobs([oldPreview]);
  } else {
    console.error(JSON.stringify({ event: "voice.video_clone_failed", creatorId: c.id, error: String(videos.reason) }));
  }
  if (Object.keys(patch).length) {
    await db
      .update(creators)
      .set({ ...patch, voiceClonedAt: new Date().toISOString() })
      .where(eq(creators.id, c.id));
  }
  return {
    live: live.status === "fulfilled" ? { ok: true } : { ok: false, reason: liveFailure(live.reason) },
    videos: videos.status === "fulfilled" ? { ok: true } : { ok: false, reason: videoFailure(videos.reason) },
  };
}

/** Volta à voz padrão nos dois lugares e apaga o clone da Anam. */
export async function resetCreatorVoice(c: Creator): Promise<void> {
  const clone = c.anamStockVoiceId ? c.anamVoiceId : null;
  await db
    .update(creators)
    .set({
      anamVoiceId: c.anamStockVoiceId ?? c.anamVoiceId,
      anamStockVoiceId: null,
      falVoiceId: null,
      voicePreviewUrl: null,
      voiceClonedAt: null,
    })
    .where(eq(creators.id, c.id));
  if (clone) await deleteVoice(clone).catch(() => {});
  await deleteBlobs([keyFromPublicUrl(c.voicePreviewUrl)]);
}
