/**
 * Anam: avatar realista em tempo real (rosto e voz) no navegador, com o nosso
 * Claude como cérebro (llmId CUSTOMER_CLIENT_V1). O servidor cria o token da
 * sessão, cria avatares por foto e lista vozes; a chave nunca vai para o navegador.
 * Docs: https://anam.ai/docs/api-reference/sessions/create-session-token
 */

const BASE_URL = "https://api.anam.ai/v1";
/**
 * Modelo dos avatares criados por foto: o Cara 4 guarda melhor o rosto de uma
 * foto só (o 4.1 Express mexe mais a boca, mas o rosto ficava menos parecido).
 */
const CREATE_MODEL = "cara-4";
/**
 * Nas sessões e nos vídeos, o primeiro destes que o avatar aceita. Cada avatar
 * diz os modelos que aceita (availableVersions), e pedir outro dá erro: os
 * avatares de antes, feitos no 4.1 Express, seguem nele.
 * Docs: https://anam.ai/docs/introduction/models
 */
const PREFERRED_MODELS = ["cara-4", "cara-4.1-express"] as const;
const FALLBACK_MODEL = "cara-4.1-express";
/** Ler os modelos do avatar não pode segurar a abertura da live. */
const MODEL_LOOKUP_TIMEOUT_MS = 3_000;
/** Tempo máximo de uma chamada comum à Anam. */
const CALL_TIMEOUT_MS = 10_000;
/** Criar avatar por foto processa a imagem: leva mais tempo. */
const CREATE_AVATAR_TIMEOUT_MS = 30_000;
/** Teto por sessão: limita custo (a Anam cobra por segundo). */
const MAX_SESSION_SECONDS = 300;

export class AnamError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function anamConfigured(): boolean {
  return Boolean(process.env.ANAM_API_KEY);
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.ANAM_API_KEY;
  if (!key) throw new AnamError("ANAM_API_KEY não configurada.");
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${key}`,
        // Com FormData, o fetch monta o Content-Type com o boundary sozinho.
        ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
        ...init.headers,
      },
      signal: init.signal ?? AbortSignal.timeout(CALL_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
      throw new AnamError("A Anam demorou para responder.", 504);
    }
    throw err;
  }
  const body = (await res.json().catch(() => null)) as (T & { message?: string; error?: string }) | null;
  if (!res.ok || !body) {
    throw new AnamError(body?.message ?? body?.error ?? `Anam respondeu ${res.status}`, res.status);
  }
  return body;
}

/**
 * Clona uma voz a partir de uma amostra (POST /v1/voices, multipart, até 4,5 MB).
 * Devolve o id da voz nova. Pode exigir um plano da Anam com voz própria (403).
 */
export async function createClonedVoice(input: { name: string; audio: Blob; language: string }): Promise<string> {
  const form = new FormData();
  form.set("name", input.name);
  form.set("language", input.language);
  form.set("description", "Voz do criador no Avatara");
  form.set("audioFile", input.audio, "amostra.wav");
  const voice = await call<{ id?: string }>("/voices", { method: "POST", body: form, signal: AbortSignal.timeout(90_000) });
  if (!voice.id) throw new AnamError("A Anam não devolveu o id da voz.");
  return voice.id;
}

/** Apaga uma voz clonada. */
export async function deleteVoice(id: string): Promise<void> {
  const key = process.env.ANAM_API_KEY;
  if (!key) return;
  const res = await fetch(`${BASE_URL}/voices/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  // 404: a voz já não existe, que é o que se queria.
  if (!res.ok && res.status !== 404) throw new AnamError(`DELETE /voices failed: ${res.status}`, res.status);
}

/**
 * Token de uso único (1 sessão, válido por 1 min) para o navegador abrir uma
 * sessão do avatar. O cliente pede um token novo a cada abertura.
 */
/** O modelo para um avatar: o primeiro preferido que ele aceita, senão o padrão dele. */
export function pickModel(available: readonly string[] | null | undefined, active: string | null | undefined): string {
  return PREFERRED_MODELS.find((m) => available?.includes(m)) ?? active ?? FALLBACK_MODEL;
}

/** Os modelos de cada avatar não mudam: guardados enquanto o worker vive. */
const modelCache = new Map<string, string>();

/**
 * O modelo para abrir uma sessão ou gravar um vídeo com este avatar. Se a Anam
 * não responder a tempo, devolve null: sem avatarModel, ela usa o padrão do avatar.
 */
async function modelFor(avatarId: string): Promise<string | null> {
  const known = modelCache.get(avatarId);
  if (known) return known;
  try {
    const a = await call<{ availableVersions?: string[]; activeVersion?: string }>(`/avatars/${encodeURIComponent(avatarId)}`, {
      signal: AbortSignal.timeout(MODEL_LOOKUP_TIMEOUT_MS),
    });
    const model = pickModel(a.availableVersions, a.activeVersion);
    modelCache.set(avatarId, model);
    return model;
  } catch (err) {
    console.error(JSON.stringify({ event: "anam.model_lookup_failed", avatarId, error: String(err) }));
    return null;
  }
}

export async function createSessionToken(input: {
  name: string;
  avatarId: string;
  /** Sem voz no modo `passthrough`: o áudio vem do navegador. */
  voiceId?: string;
  /**
   * Áudio direto: o navegador manda o áudio (a voz do criador, ao vivo) e o avatar
   * mexe a boca com ele; sem LLM e sem a voz da Anam.
   * Docs: https://anam.ai/docs/javascript-sdk/examples/custom-tts
   */
  passthrough?: boolean;
  /** Teto da sessão em segundos (a live paga usa a reserva da sessão). Padrão: 300. */
  maxSessionSeconds?: number;
  /** Rótulo para achar a sessão depois (findSessionsByLabel). */
  clientLabel?: string;
  /** Sessões que o token abre. O SDK tenta de novo com o mesmo token; a live paga usa 1. */
  maxSessions?: number;
}): Promise<string> {
  const model = await modelFor(input.avatarId);
  const data = await call<{ sessionToken: string }>("/auth/session-token", {
    method: "POST",
    body: JSON.stringify({
      personaConfig: input.passthrough
        ? {
            name: input.name,
            avatarId: input.avatarId,
            ...(model ? { avatarModel: model } : {}),
            enableAudioPassthrough: true,
            maxSessionLengthSeconds: Math.max(30, Math.floor(input.maxSessionSeconds ?? MAX_SESSION_SECONDS)),
          }
        : {
            name: input.name,
            avatarId: input.avatarId,
            ...(model ? { avatarModel: model } : {}),
            voiceId: input.voiceId,
            llmId: "CUSTOMER_CLIENT_V1", // o texto vem do nosso Claude
            languageCode: "pt",
            maxSessionLengthSeconds: Math.max(30, Math.floor(input.maxSessionSeconds ?? MAX_SESSION_SECONDS)),
            skipGreeting: true,
          },
      // Vídeo em pé (768×1152, o maior em pé que a Anam aceita), como numa live de celular.
      // "high" começa no perfil de bitrate alto: sem ele, a sessão abre borrada e melhora aos poucos.
      sessionOptions: { videoWidth: 768, videoHeight: 1152, videoQuality: "high" },
      ...(input.clientLabel ? { clientLabel: input.clientLabel } : {}),
      // O SDK tenta abrir a sessão até 3 vezes com o mesmo token.
      maxSessions: input.maxSessions ?? 3,
      // A Anam aceita de 120 a 3600 s; usamos o mínimo.
      expiresInSeconds: 120,
    }),
  });
  if (!data.sessionToken) throw new AnamError("A Anam não devolveu o token.");
  return data.sessionToken;
}

/** O que a Anam sabe do tempo de uma sessão. Campos null: a sessão ainda está ativa. */
export interface AnamSession {
  id: string;
  clientLabel: string | null;
  startTime: string | null;
  endTime: string | null;
  sessionLengthMs: number | null;
}

/**
 * As sessões abertas com um rótulo (clientLabel do token). A busca da Anam
 * também casa pelo id, então o filtro exato fica aqui.
 * Docs: https://anam.ai/docs/api-reference/sessions/list-sessions
 */
export async function findSessionsByLabel(label: string): Promise<AnamSession[]> {
  const q = new URLSearchParams({ search: label, perPage: "10" });
  const data = await call<{ data?: AnamSession[] }>(`/sessions?${q}`);
  return (data.data ?? []).filter((s) => s.clientLabel === label);
}

/**
 * Encerra uma sessão pelo servidor. Repetir é seguro (200 se já acabou). A
 * chave da Anam precisa de escrita em sessões.
 * Docs: https://anam.ai/docs/api-reference/sessions/stop-session
 */
export async function stopSession(id: string): Promise<void> {
  try {
    await call<unknown>(`/sessions/${encodeURIComponent(id)}/stop`, { method: "POST", body: "{}" });
  } catch (err) {
    // 200 sem corpo é sucesso; 404 é uma sessão que nunca chegou a um motor.
    if (err instanceof AnamError && (err.status === 200 || err.status === 404)) return;
    throw err;
  }
}

/** Um vídeo renderizado no servidor da Anam, a partir de um roteiro. */
export interface AnamAvatarVideo {
  id: string;
  status: "queued" | "pending" | "running" | "finalizing" | "completed" | "failed" | "cancelled";
  /** A URL do MP4 vale 1 hora; ler o vídeo de novo dá uma URL nova. */
  content?: { available?: boolean; url?: string | null } | null;
  failure?: { code?: string; message?: string; retryable?: boolean } | null;
  durationSeconds?: number | null;
}

/**
 * Pede à Anam o vídeo do avatar falando o roteiro, renderizado no servidor
 * dela (MP4 no tamanho pedido). A chave de idempotência faz um segundo pedido
 * igual devolver o mesmo trabalho. Usa uma das sessões simultâneas do plano.
 * Docs: https://anam.ai/docs/api-reference/avatar-videos/create-an-avatar-video
 */
export async function createAvatarVideo(input: {
  script: string;
  avatarId: string;
  voiceId: string;
  idempotencyKey: string;
}): Promise<AnamAvatarVideo> {
  const model = await modelFor(input.avatarId);
  const v = await call<AnamAvatarVideo>("/avatar-videos", {
    method: "POST",
    headers: { "Idempotency-Key": input.idempotencyKey },
    body: JSON.stringify({
      script: input.script.slice(0, 20_000),
      avatarId: input.avatarId,
      voiceId: input.voiceId,
      ...(model ? { avatarModel: model } : {}),
      languageCode: "pt",
      // Em pé, o maior tamanho que os modelos Cara 4 aceitam.
      videoWidth: 768,
      videoHeight: 1152,
      // A cópia fica no R2; a da Anam pode sumir em 1 dia.
      retentionSeconds: 86_400,
    }),
  });
  if (!v.id) throw new AnamError("A Anam não devolveu o vídeo.");
  return v;
}

/** Docs: https://anam.ai/docs/api-reference/avatar-videos/get-an-avatar-video */
export async function getAvatarVideo(id: string): Promise<AnamAvatarVideo> {
  return call<AnamAvatarVideo>(`/avatar-videos/${encodeURIComponent(id)}`);
}

/** Apaga o vídeo na Anam (a cópia fica no R2). Repetir é seguro. */
export async function deleteAvatarVideo(id: string): Promise<void> {
  try {
    await call<unknown>(`/avatar-videos/${encodeURIComponent(id)}`, { method: "DELETE" });
  } catch (err) {
    if (err instanceof AnamError && (err.status === 200 || err.status === 404)) return;
    throw err;
  }
}

export interface AnamAvatar {
  id: string;
  displayName: string;
  imageUrl: string | null;
  portraitImageUrl: string | null;
  idleVideoUrl: string | null;
}

/** Normaliza o avatar da Anam: campos ausentes viram null. */
function toAvatar(a: AnamAvatar): AnamAvatar {
  return {
    id: a.id,
    displayName: a.displayName,
    imageUrl: a.imageUrl ?? null,
    portraitImageUrl: a.portraitImageUrl ?? null,
    idleVideoUrl: a.idleVideoUrl ?? null,
  };
}

export async function getAvatar(id: string): Promise<AnamAvatar> {
  return toAvatar(await call<AnamAvatar>(`/avatars/${encodeURIComponent(id)}`));
}

export interface AnamVoice {
  id: string;
  displayName: string;
  gender: string | null;
  country: string | null;
}

/** Vozes em português do Brasil, por gênero. */
async function listVoices(gender: "female" | "male"): Promise<AnamVoice[]> {
  const q = new URLSearchParams({ language: "pt", country: "BR", gender, perPage: "50" });
  const data = await call<{ data: AnamVoice[] }>(`/voices?${q}`);
  return data.data ?? [];
}

/**
 * Cria um avatar realista a partir da foto do próprio criador (com o
 * consentimento dado no cadastro). A Anam pede uma foto com um único rosto;
 * "auto" ajusta enquadramento e tamanho.
 * Docs: https://anam.ai/docs/api-reference/avatars/create-avatar
 */
export async function createAvatarFromPhoto(input: {
  displayName: string;
  photo: Blob;
  /**
   * "auto": a Anam recorta e pode completar as bordas. "preserve": usa os nossos
   * pixels sem mexer; pede um PNG opaco de exatamente 1152×1152, sem EXIF.
   */
  imageProcessing?: "auto" | "preserve";
}): Promise<AnamAvatar> {
  const form = new FormData();
  form.set("displayName", input.displayName.slice(0, 60));
  form.set("avatarModel", CREATE_MODEL);
  form.set("imageProcessing", input.imageProcessing ?? "auto");
  form.set("imageFile", input.photo, input.photo.type === "image/png" ? "foto.png" : "foto.jpg");
  const a = await call<AnamAvatar>("/avatars", {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(CREATE_AVATAR_TIMEOUT_MS),
  });
  if (!a.id) throw new AnamError("A Anam não devolveu o avatar.");
  return toAvatar(a);
}

/**
 * Apaga o avatar na Anam (apagamento definitivo, para pedidos de remoção).
 * Um avatar que já não existe conta como apagado.
 * Docs: https://anam.ai/docs/api-reference/avatars/delete-avatar
 */
export async function deleteAvatar(id: string): Promise<void> {
  const key = process.env.ANAM_API_KEY;
  if (!key) throw new AnamError("ANAM_API_KEY não configurada.");
  const res = await fetch(`${BASE_URL}/avatars/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${key}` },
  });
  if (!res.ok && res.status !== 404) {
    const body = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
    throw new AnamError(body?.message ?? body?.error ?? `Anam respondeu ${res.status}`, res.status);
  }
}

/** Primeira voz pt-BR do gênero pedido (ou a definida por variável de ambiente). */
export async function defaultVoice(gender: "F" | "M"): Promise<string | null> {
  const env = gender === "F" ? process.env.ANAM_VOICE_FEMALE : process.env.ANAM_VOICE_MALE;
  if (env) return env;
  const list = await listVoices(gender === "F" ? "female" : "male").catch(() => []);
  return list[0]?.id ?? null;
}
