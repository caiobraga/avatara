import crypto from "node:crypto";
import { safeEqual } from "./crypto";

/**
 * Cliente mínimo da API v3 da HeyGen (v1 e v2 foram desligadas em 31/10/2026).
 * Docs: https://developers.heygen.com/docs/reference/create-video
 */

const BASE_URL = "https://api.heygen.com";

export class HeyGenError extends Error {}
/**
 * A HeyGen pode ter criado o vídeo (rede, tempo esgotado, 5xx, 408, 409 de pedido
 * em andamento ou 2xx com corpo ilegível): repetir com a mesma chave.
 */
export class HeyGenUncertainError extends HeyGenError {}

export function heygenConfigured(): boolean {
  return Boolean(process.env.HEYGEN_API_KEY);
}

/** Tempo máximo das leituras (getVideo roda na renderização da página do pedido); o POST de createVideo tem limite próprio. */
const TIMEOUT_MS = 15_000;

/**
 * Mensagem nossa, em pt-BR, para o erro da HeyGen. A original (em inglês, às
 * vezes com o estado da conta) vai só para o log, nunca para a tela.
 */
function userMessage(status: number): string {
  if (status === 401 || status === 403) return "A geração de vídeo está indisponível agora.";
  if (status === 402) return "Sem créditos de vídeo no momento. Tente mais tarde.";
  if (status === 429) return "Muitos pedidos de vídeo agora. Tente em alguns minutos.";
  return "A HeyGen não conseguiu atender agora. Tente de novo.";
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.HEYGEN_API_KEY;
  if (!key) {
    console.error(JSON.stringify({ event: "heygen.config_missing" }));
    throw new HeyGenError("A geração de vídeo não está configurada.");
  }
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        "X-Api-Key": key,
        "Content-Type": "application/json",
        Accept: "application/json",
        ...init.headers,
      },
      cache: "no-store",
      signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    console.error(JSON.stringify({ event: "heygen.network_error", path, error: String(err) }));
    throw new HeyGenUncertainError("A HeyGen demorou para responder. Tente de novo.");
  }
  const body = (await res.json().catch(() => null)) as
    | { data?: T; error?: { code?: string; message?: string } | string; message?: string }
    | null;
  if (!res.ok || !body?.data) {
    const err = body?.error;
    const raw = (typeof err === "string" ? err : err?.message) ?? body?.message ?? null;
    console.error(JSON.stringify({ event: "heygen.api_error", path, status: res.status, error: raw }));
    // Um 2xx sem `data` legível (corpo cortado ou tempo esgotado no res.json()) foi aceito:
    // tratá-lo como recusa trocaria a chave de idempotência e poderia pagar dois vídeos.
    const uncertain = res.ok || res.status >= 500 || res.status === 408 || res.status === 409;
    throw uncertain ? new HeyGenUncertainError(userMessage(res.status)) : new HeyGenError(userMessage(res.status));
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
  // Uma foto relativa (ex.: o retrato padrão) não chega à HeyGen: é recusa, nenhum vídeo é criado.
  if (input.source.kind === "image" && !/^https:\/\//.test(input.source.imageUrl)) {
    throw new HeyGenError("Este avatar ainda não tem foto para vídeo.");
  }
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
    // O POST não roda na renderização da página: pode esperar mais que as leituras.
    signal: AbortSignal.timeout(60_000),
  });
  return data.video_id;
}

/** Token do aviso da HeyGen: HMAC do id do pedido, calculado num só lugar. */
export function callbackToken(orderId: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(orderId).digest("hex").slice(0, 32);
}

/** Confere o token da URL do aviso. Sem HEYGEN_CALLBACK_SECRET, nenhum aviso é aceito. */
export function verifyHeygenCallback(orderId: string, token: string): boolean {
  const secret = process.env.HEYGEN_CALLBACK_SECRET;
  if (!secret) return false;
  return safeEqual(callbackToken(orderId, secret), token);
}

/** O estado do vídeo, reduzido aos três que o resto do app usa. */
export interface VideoStatus {
  state: "running" | "completed" | "failed";
  videoUrl: string | null;
  thumbnailUrl: string | null;
  /** Mensagem nossa para o vendedor; o motivo da HeyGen fica só no log. */
  failure: string | null;
}

export async function getVideo(videoId: string): Promise<VideoStatus> {
  const d = await call<{
    status: string;
    video_url?: string | null;
    thumbnail_url?: string | null;
    failure_message?: string | null;
    failure_code?: string | null;
  }>(`/v3/videos/${encodeURIComponent(videoId)}`);
  // "completed" sem URL continua "running": a próxima consulta pega a URL, e o limite
  // de tempo de vídeo parado vale também para esse caso.
  const state =
    d.status === "completed" && d.video_url
      ? "completed"
      : d.status === "failed" || d.status === "cancelled"
        ? "failed"
        : "running";
  // Só um vídeo que falhou tem motivo: failure_message pode vir preenchido em outros estados.
  const raw = state === "failed" ? (d.failure_message ?? d.failure_code ?? "sem motivo") : null;
  if (raw) console.error(JSON.stringify({ event: "heygen.video_failed", videoId, error: raw }));
  return {
    state,
    videoUrl: d.video_url ?? null,
    thumbnailUrl: d.thumbnail_url ?? null,
    failure: raw ? "A HeyGen não conseguiu gerar este vídeo. Tente de novo." : null,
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

/**
 * A voz pt-BR da HeyGen para o gênero da persona (o Rafa não pode sair com voz de
 * mulher). Sem voz desse gênero, a primeira pt-BR de qualquer gênero; sem HeyGen
 * ou com erro na lista, null.
 */
export async function defaultHeygenVoice(gender: "F" | "M"): Promise<string | null> {
  if (!heygenConfigured()) return null;
  const vs = await listPortugueseVoices().catch(() => []);
  const want = gender === "M" ? "male" : "female";
  return vs.find((v) => v.gender?.toLowerCase() === want)?.id ?? vs[0]?.id ?? null;
}
