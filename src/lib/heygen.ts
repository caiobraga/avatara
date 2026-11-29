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

/*
 * Gêmeo digital (digital twin): a HeyGen treina o avatar e clona a voz a partir
 * do vídeo que o criador gravou no navegador. Só gera vídeo depois que a look
 * termina o treino e o grupo passa pelo consentimento da própria HeyGen.
 * Docs: https://developers.heygen.com/docs/avatar-from-video
 */

/** A HeyGen aceita base64 até 16 MB depois de decodificado. */
export const TWIN_BASE64_MAX_BYTES = 16_000_000;

export interface TwinCreated {
  lookId: string;
  groupId: string;
  voiceId: string | null;
}

export type TwinFootage = { kind: "url"; url: string } | { kind: "bytes"; data: Blob };

export async function createDigitalTwin(input: {
  name: string;
  footage: TwinFootage;
  idempotencyKey: string;
}): Promise<TwinCreated> {
  const file =
    input.footage.kind === "url"
      ? { type: "url", url: input.footage.url }
      : {
          type: "base64",
          media_type: input.footage.data.type.split(";")[0] || "video/webm",
          data: Buffer.from(await input.footage.data.arrayBuffer()).toString("base64"),
        };
  const d = await call<{
    avatar_item?: { id?: string; default_voice_id?: string | null; group_id?: string };
    avatar_group?: { id?: string; default_voice_id?: string | null };
  }>("/v3/avatars", {
    method: "POST",
    body: JSON.stringify({ type: "digital_twin", name: input.name.slice(0, 60), file }),
    headers: { "Idempotency-Key": input.idempotencyKey.replace(/[^A-Za-z0-9_:.-]/g, "_") },
  });
  const lookId = d.avatar_item?.id;
  const groupId = d.avatar_group?.id ?? d.avatar_item?.group_id;
  if (!lookId || !groupId) throw new HeyGenError("A HeyGen não devolveu o avatar.");
  return { lookId, groupId, voiceId: d.avatar_item?.default_voice_id ?? d.avatar_group?.default_voice_id ?? null };
}

/** Link da HeyGen (24 h, uso único) em que a pessoa grava o consentimento pela webcam. */
export async function requestTwinConsent(groupId: string, rerouteUrl: string | null): Promise<string> {
  const d = await call<{ url?: string | null }>(`/v3/avatars/${encodeURIComponent(groupId)}/consent`, {
    method: "POST",
    body: JSON.stringify(rerouteUrl ? { reroute_url: rerouteUrl } : {}),
  });
  if (!d.url) throw new HeyGenError("A HeyGen não devolveu o link de consentimento.");
  return d.url;
}

interface HeyGenAvatarError {
  code?: string;
  message?: string;
}

export interface TwinState {
  /** "processing", "completed" ou "failed". */
  lookStatus: string;
  /** "pending", "accepted", "rejected" ou null (ainda não pedido). */
  consentStatus: string | null;
  error: string | null;
}

export async function getTwinState(lookId: string, groupId: string): Promise<TwinState> {
  const [look, group] = await Promise.all([
    call<{ status?: string; error?: HeyGenAvatarError | null }>(`/v3/avatars/looks/${encodeURIComponent(lookId)}`),
    call<{ status?: string; consent_status?: string | null; error?: HeyGenAvatarError | null }>(
      `/v3/avatars/${encodeURIComponent(groupId)}`,
    ),
  ]);
  const err = look.error ?? group.error;
  return {
    lookStatus: look.status ?? "processing",
    consentStatus: group.consent_status ?? null,
    error: err ? (err.message ?? err.code ?? null) : null,
  };
}

/** Apaga o gêmeo (grupo e looks) e a voz clonada, que a HeyGen guarda à parte. */
export async function deleteDigitalTwin(groupId: string | null, voiceId: string | null): Promise<void> {
  if (groupId) await call(`/v3/avatars/${encodeURIComponent(groupId)}`, { method: "DELETE" });
  if (voiceId) await call(`/v3/models/audio/voices/${encodeURIComponent(voiceId)}`, { method: "DELETE" });
}
