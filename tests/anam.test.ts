import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AnamError, createSessionToken, defaultVoice, pickModel } from "../src/lib/anam";

const session = { name: "Luna", avatarId: "av_1", voiceId: "vo_1" };

/** A Anam falsa: a leitura do avatar devolve os modelos dele; o resto, uma cópia nova de `body`. */
function answer(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>, body: unknown, status = 200, versions = ["cara-4", "cara-4.1-express"]) {
  fetchMock.mockImplementation(async (url) =>
    String(url).includes("/avatars/")
      ? new Response(JSON.stringify({ availableVersions: versions, activeVersion: "cara-4.1-express" }))
      : new Response(JSON.stringify(body), { status }),
  );
}
/** A chamada que pede o token (a leitura do avatar vem antes dela). */
function tokenCall(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>) {
  const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/auth/session-token"));
  if (!call) throw new Error("sem chamada do token");
  return call;
}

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
    answer(fetchMock, { sessionToken: "tok" });
    await expect(createSessionToken(session)).resolves.toBe("tok");
    const [url, init] = tokenCall(fetchMock);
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
    answer(fetchMock, { sessionToken: "tok" });
    await createSessionToken(session);
    const body = JSON.parse(String(tokenCall(fetchMock)[1]?.body));
    expect(body.expiresInSeconds).toBeGreaterThanOrEqual(120);
    expect(body.expiresInSeconds).toBeLessThanOrEqual(3600);
    // O SDK tenta abrir a sessão até 3 vezes com o mesmo token.
    expect(body.maxSessions).toBeGreaterThanOrEqual(3);
    expect(body.maxSessions).toBeLessThanOrEqual(100);
  });

  it("resposta 429 vira AnamError com o status", async () => {
    answer(fetchMock, { message: "busy" }, 429);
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
    answer(fetchMock, {});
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

  it("a sessão pede o Cara 4 quando o avatar aceita", async () => {
    answer(fetchMock, { sessionToken: "tok" });
    await createSessionToken({ ...session, avatarId: "av_cara4" });
    expect(JSON.parse(String(tokenCall(fetchMock)[1]?.body)).personaConfig.avatarModel).toBe("cara-4");
  });

  it("um avatar feito no 4.1 Express segue nele", async () => {
    answer(fetchMock, { sessionToken: "tok" }, 200, ["cara-4.1-express"]);
    await createSessionToken({ ...session, avatarId: "av_express" });
    expect(JSON.parse(String(tokenCall(fetchMock)[1]?.body)).personaConfig.avatarModel).toBe("cara-4.1-express");
  });

  it("sem a leitura do avatar, a sessão abre com o padrão dele", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).includes("/avatars/")
        ? new Response(JSON.stringify({ message: "fora" }), { status: 503 })
        : new Response(JSON.stringify({ sessionToken: "tok" })),
    );
    await expect(createSessionToken({ ...session, avatarId: "av_fora" })).resolves.toBe("tok");
    expect(JSON.parse(String(tokenCall(fetchMock)[1]?.body)).personaConfig).not.toHaveProperty("avatarModel");
  });

  it("escolhe o primeiro modelo preferido que o avatar aceita", () => {
    expect(pickModel(["cara-4.1-express", "cara-4"], "cara-4.1-express")).toBe("cara-4");
    expect(pickModel(["cara-4.1-express"], null)).toBe("cara-4.1-express");
    expect(pickModel([], "cara-4-latest")).toBe("cara-4-latest");
    expect(pickModel(undefined, undefined)).toBe("cara-4.1-express");
  });
});
