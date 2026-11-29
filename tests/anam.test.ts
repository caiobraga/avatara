import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnamError, createSessionToken, defaultVoice } from "../src/lib/anam";

const session = { name: "Luna", avatarId: "av_1", voiceId: "vo_1" };

describe("Anam", () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubEnv("ANAM_API_KEY", "test-key");
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("cria o token de sessão curto e com o Claude como cérebro", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ sessionToken: "tok" })));
    await expect(createSessionToken(session)).resolves.toBe("tok");
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.anam.ai/v1/auth/session-token");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      personaConfig: { llmId: "CUSTOMER_CLIENT_V1", maxSessionLengthSeconds: 300, avatarId: "av_1", voiceId: "vo_1" },
    });
  });

  it("respeita os limites documentados da Anam para o token", async () => {
    // https://anam.ai/docs/api-reference/sessions/create-session-token
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ sessionToken: "tok" })));
    await createSessionToken(session);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.expiresInSeconds).toBeGreaterThanOrEqual(120);
    expect(body.expiresInSeconds).toBeLessThanOrEqual(3600);
    // O SDK tenta abrir a sessão até 3 vezes com o mesmo token.
    expect(body.maxSessions).toBeGreaterThanOrEqual(3);
    expect(body.maxSessions).toBeLessThanOrEqual(100);
  });

  it("resposta 429 vira AnamError com o status", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ message: "busy" }), { status: 429 }));
    const err = await createSessionToken(session).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AnamError);
    expect((err as AnamError).status).toBe(429);
  });

  it("sem ANAM_API_KEY, lança sem chamar a API", async () => {
    vi.stubEnv("ANAM_API_KEY", "");
    await expect(createSessionToken(session)).rejects.toBeInstanceOf(AnamError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resposta 200 sem token lança", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({})));
    await expect(createSessionToken(session)).rejects.toThrow("não devolveu o token");
  });

  it("a voz definida por variável de ambiente vale sem chamar a API", async () => {
    vi.stubEnv("ANAM_VOICE_FEMALE", "voz_f");
    await expect(defaultVoice("F")).resolves.toBe("voz_f");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("com a lista de vozes fora do ar, devolve null", async () => {
    vi.stubEnv("ANAM_VOICE_MALE", "");
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(defaultVoice("M")).resolves.toBeNull();
  });
});
