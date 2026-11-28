/**
 * Cliente mínimo da API v3 da HeyGen (v1 e v2 foram desligadas em 31/10/2026).
 * Docs: https://developers.heygen.com/docs/reference/create-video
 */

const BASE_URL = "https://api.heygen.com";

export class HeyGenError extends Error {}

export function heygenConfigured(): boolean {
  return Boolean(process.env.HEYGEN_API_KEY);
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.HEYGEN_API_KEY;
  if (!key) throw new HeyGenError("HEYGEN_API_KEY não configurada.");
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      "X-Api-Key": key,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...init.headers,
    },
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } | string; message?: string }
    | null;
  if (!res.ok || !body?.data) {
    const err = body?.error;
    const msg =
      (typeof err === "string" ? err : err?.message) ?? body?.message ?? `HeyGen respondeu ${res.status}`;
    throw new HeyGenError(msg);
  }
  return body.data;
}

export type VideoSource =
  | { kind: "avatar"; avatarId: string }
  | { kind: "image"; imageUrl: string };

/** Pede o vídeo vertical (9:16, para TikTok/Shopee). Devolve o id do vídeo. */
export async function createVideo(input: {
  source: VideoSource;
  script: string;
  voiceId?: string | null;
  title: string;
  idempotencyKey: string;
  /** Aviso da HeyGen quando o vídeo termina (só um empurrão: o status é relido). */
  callbackUrl?: string | null;
  callbackId?: string;
}): Promise<string> {
  const common = {
    script: input.script,
    ...(input.voiceId ? { voice_id: input.voiceId } : {}),
    title: input.title.slice(0, 200),
    aspect_ratio: "9:16",
    resolution: "720p",
    ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
    ...(input.callbackId ? { callback_id: input.callbackId } : {}),
  };
  const body =
    input.source.kind === "avatar"
      ? { type: "avatar", avatar_id: input.source.avatarId, ...common }
      : { type: "image", image: { type: "url", url: input.source.imageUrl }, ...common };
  const data = await call<{ video_id: string }>("/v3/videos", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Idempotency-Key": input.idempotencyKey.replace(/[^A-Za-z0-9_:.-]/g, "_") },
  });
  return data.video_id;
}

export interface VideoStatus {
  status: "pending" | "processing" | "completed" | "failed" | "waiting" | string;
  videoUrl: string | null;
  thumbnailUrl: string | null;
  failure: string | null;
}

export async function getVideo(videoId: string): Promise<VideoStatus> {
  const d = await call<{
    status: string;
    video_url?: string | null;
    captioned_video_url?: string | null;
    thumbnail_url?: string | null;
    failure_message?: string | null;
    failure_code?: string | null;
  }>(`/v3/videos/${encodeURIComponent(videoId)}`);
  return {
    status: d.status,
    videoUrl: d.video_url ?? null,
    thumbnailUrl: d.thumbnail_url ?? null,
    failure: d.failure_message ?? d.failure_code ?? null,
  };
}

export interface AvatarLook {
  id: string;
  name: string;
  gender: string | null;
  previewImageUrl: string | null;
  previewVideoUrl: string | null;
  defaultVoiceId: string | null;
  orientation: string | null;
}

/** Avatares públicos (licenciados pela HeyGen), usados como avatares de demonstração. */
export async function listPublicLooks(limit = 50): Promise<AvatarLook[]> {
  const items = await call<
    Array<{
      id: string;
      name: string;
      gender?: string | null;
      preview_image_url?: string | null;
      preview_video_url?: string | null;
      default_voice_id?: string | null;
      preferred_orientation?: string | null;
      status?: string;
    }>
  >(`/v3/avatars/looks?ownership=public&limit=${limit}`);
  return items.map((a) => ({
    id: a.id,
    name: a.name,
    gender: a.gender ?? null,
    previewImageUrl: a.preview_image_url ?? null,
    previewVideoUrl: a.preview_video_url ?? null,
    defaultVoiceId: a.default_voice_id ?? null,
    orientation: a.preferred_orientation ?? null,
  }));
}

export interface Voice {
  id: string;
  name: string;
  gender: string | null;
  locale: string | null;
}

/** Vozes públicas em português do Brasil. */
export async function listPortugueseVoices(): Promise<Voice[]> {
  const items = await call<
    Array<{ voice_id: string; name: string; gender?: string | null; locale?: string | null; status?: string }>
  >(`/v3/models/audio/voices?type=public&language=pt&locale=pt-BR&limit=50`);
  return items
    .filter((v) => !v.status || v.status === "ACTIVE")
    .map((v) => ({ id: v.voice_id, name: v.name, gender: v.gender ?? null, locale: v.locale ?? null }));
}
