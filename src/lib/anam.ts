/**
 * Anam: avatar realista em tempo real (rosto e voz) no navegador, com o nosso
 * Claude como cérebro (llmId CUSTOMER_CLIENT_V1). O servidor só cria o token da
 * sessão; a chave nunca vai para o navegador.
 * Docs: https://anam.ai/docs/api-reference/sessions/create-session-token
 */

const BASE_URL = "https://api.anam.ai/v1";
/** Teto por sessão: limita custo (a Anam cobra por segundo). */
export const MAX_SESSION_SECONDS = 300;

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
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers },
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as (T & { message?: string; error?: string }) | null;
  if (!res.ok || !body) {
    throw new AnamError(body?.message ?? body?.error ?? `Anam respondeu ${res.status}`, res.status);
  }
  return body;
}

/** Token de uso único para o navegador abrir uma sessão do avatar. */
export async function createSessionToken(input: {
  name: string;
  avatarId: string;
  voiceId: string;
}): Promise<string> {
  const data = await call<{ sessionToken: string }>("/auth/session-token", {
    method: "POST",
    body: JSON.stringify({
      personaConfig: {
        name: input.name,
        avatarId: input.avatarId,
        avatarModel: "cara-4.1-express",
        voiceId: input.voiceId,
        llmId: "CUSTOMER_CLIENT_V1", // o texto vem do nosso Claude
        languageCode: "pt",
        maxSessionLengthSeconds: MAX_SESSION_SECONDS,
        skipGreeting: true,
      },
      // Vídeo em pé (9:16 aproximado), como numa live de celular.
      sessionOptions: { videoWidth: 768, videoHeight: 1152 },
      maxSessions: 3,
      expiresInSeconds: 120,
    }),
  });
  return data.sessionToken;
}

export interface AnamAvatar {
  id: string;
  displayName: string;
  imageUrl: string | null;
  portraitImageUrl: string | null;
  idleVideoUrl: string | null;
}

export async function getAvatar(id: string): Promise<AnamAvatar> {
  const a = await call<AnamAvatar>(`/avatars/${encodeURIComponent(id)}`);
  return {
    id: a.id,
    displayName: a.displayName,
    imageUrl: a.imageUrl ?? null,
    portraitImageUrl: a.portraitImageUrl ?? null,
    idleVideoUrl: a.idleVideoUrl ?? null,
  };
}

export interface AnamVoice {
  id: string;
  displayName: string;
  gender: string | null;
  country: string | null;
}

/** Vozes em português do Brasil, por gênero. */
export async function listVoices(gender: "female" | "male"): Promise<AnamVoice[]> {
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
export async function createAvatarFromPhoto(input: { displayName: string; photo: Blob }): Promise<AnamAvatar> {
  const key = process.env.ANAM_API_KEY;
  if (!key) throw new AnamError("ANAM_API_KEY não configurada.");
  const form = new FormData();
  form.set("displayName", input.displayName.slice(0, 60));
  form.set("avatarModel", "cara-4.1-express");
  form.set("imageProcessing", "auto");
  form.set("imageFile", input.photo, "foto.jpg");
  const res = await fetch(`${BASE_URL}/avatars`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  const body = (await res.json().catch(() => null)) as (AnamAvatar & { message?: string; error?: string }) | null;
  if (!res.ok || !body?.id) {
    throw new AnamError(body?.message ?? body?.error ?? `Anam respondeu ${res.status}`, res.status);
  }
  return {
    id: body.id,
    displayName: body.displayName,
    imageUrl: body.imageUrl ?? null,
    portraitImageUrl: body.portraitImageUrl ?? null,
    idleVideoUrl: body.idleVideoUrl ?? null,
  };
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
