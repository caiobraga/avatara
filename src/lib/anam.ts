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
