import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createVideo,
  defaultHeygenVoice,
  getVideo,
  HeyGenError,
  HeyGenUncertainError,
} from "../src/lib/heygen";

describe("HeyGen v3", () => {
  const fetchMock = vi.fn<typeof fetch>();
  /** A n-ésima chamada ao fetch, com cabeçalhos e corpo já lidos. */
  const sent = (n = 0) => {
    const [url, init] = fetchMock.mock.calls[n];
    return {
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body)) as unknown,
    };
  };
  beforeEach(() => {
    vi.stubEnv("HEYGEN_API_KEY", "test-key");
    vi.stubGlobal("fetch", fetchMock);
    // O cliente registra os erros no log em JSON; nos testes, só polui a saída.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("pede vídeo vertical de avatar com a chave e idempotência", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { video_id: "v1" } })));
    const id = await createVideo({
      source: { kind: "avatar", avatarId: "look_1" },
      script: "Oi, gente!",
      voiceId: "voice_pt",
      title: "@lu · Sérum",
      idempotencyKey: "pedido 1",
    });
    expect(id).toBe("v1");
    const { url, headers, body } = sent();
    expect(url).toBe("https://api.heygen.com/v3/videos");
    expect(headers["X-Api-Key"]).toBe("test-key");
    expect(headers["Idempotency-Key"]).toBe("pedido_1");
    expect(body).toMatchObject({
      type: "avatar",
      avatar_id: "look_1",
      script: "Oi, gente!",
      voice_id: "voice_pt",
      aspect_ratio: "9:16",
    });
  });

  it("usa a foto quando o criador não tem avatar pronto", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { video_id: "v2" } })));
    await createVideo({
      source: { kind: "image", imageUrl: "https://x/foto.jpg" },
      script: "Oi",
      title: "t",
      idempotencyKey: "k",
    });
    expect(sent().body).toMatchObject({
      type: "image",
      image: { type: "url", url: "https://x/foto.jpg" },
    });
  });

  it("lê a falha do vídeo e mostra só a nossa mensagem", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "v1", status: "failed", failure_message: "insufficient credits" } })),
    );
    const video = await getVideo("v1");
    expect(video).toMatchObject({ state: "failed", videoUrl: null });
    // O motivo da HeyGen (em inglês, às vezes com o estado da conta) fica só no log.
    expect(video.failure).toContain("não conseguiu gerar");
    expect(video.failure).not.toContain("credits");
  });

  it("trata cancelado como falha e o resto como em andamento", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: { status: "cancelled" } })));
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ data: { status: "processing" } })));
    expect((await getVideo("a")).state).toBe("failed");
    expect((await getVideo("b")).state).toBe("running");
  });

  it("troca o erro da API por mensagem nossa, sem repassar o texto original", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "invalid avatar" } }), { status: 400 }),
    );
    await expect(getVideo("x")).rejects.toThrow("A HeyGen não conseguiu atender agora");
  });

  it("avisa quando faltam créditos (402)", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "no credits" }), { status: 402 }));
    await expect(getVideo("x")).rejects.toThrow("Sem créditos de vídeo");
  });

  describe("createVideo: recusa ou resposta incerta", () => {
    const video = (imageUrl?: string) =>
      createVideo({
        source: imageUrl ? { kind: "image", imageUrl } : { kind: "avatar", avatarId: "look_1" },
        script: "Oi",
        voiceId: "voice_pt",
        title: "t",
        idempotencyKey: "k",
      });

    it("erro de rede é incerto: o vídeo pode existir", async () => {
      fetchMock.mockRejectedValue(new TypeError("fetch failed"));
      await expect(video()).rejects.toBeInstanceOf(HeyGenUncertainError);
    });

    it.each([
      ["500", () => new Response("{}", { status: 500 })],
      ["200 sem data", () => new Response("{}", { status: 200 })],
      ["409", () => new Response("{}", { status: 409 })],
    ])("%s é incerto", async (_name, response) => {
      fetchMock.mockResolvedValue(response());
      await expect(video()).rejects.toBeInstanceOf(HeyGenUncertainError);
    });

    it.each([400, 402])("%i é recusa: nenhum vídeo foi criado", async (status) => {
      fetchMock.mockResolvedValue(new Response("{}", { status }));
      const err = await video().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HeyGenError);
      expect(err).not.toBeInstanceOf(HeyGenUncertainError);
    });

    it("foto relativa é recusa, sem chamar a API", async () => {
      const err = await video("/avatars/placeholder.svg").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HeyGenError);
      expect(err).not.toBeInstanceOf(HeyGenUncertainError);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it("completed sem URL ainda está em andamento", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { status: "completed", video_url: null } })));
    expect((await getVideo("v1")).state).toBe("running");
  });

  describe("defaultHeygenVoice", () => {
    const voices = (list: Array<{ voice_id: string; name: string; gender: string }>) =>
      new Response(JSON.stringify({ data: list }));

    it("escolhe a voz do gênero da persona", async () => {
      fetchMock.mockResolvedValue(
        voices([
          { voice_id: "f1", name: "Ana", gender: "Female" },
          { voice_id: "m1", name: "Rafa", gender: "Male" },
        ]),
      );
      await expect(defaultHeygenVoice("M")).resolves.toBe("m1");
    });

    it("sem voz desse gênero, usa a primeira pt-BR", async () => {
      fetchMock.mockResolvedValue(voices([{ voice_id: "f1", name: "Ana", gender: "Female" }]));
      await expect(defaultHeygenVoice("M")).resolves.toBe("f1");
    });

    it("sem HEYGEN_API_KEY, null sem chamar a API", async () => {
      vi.stubEnv("HEYGEN_API_KEY", "");
      await expect(defaultHeygenVoice("F")).resolves.toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it("recusa sem chave configurada, sem chamar a API", async () => {
    vi.stubEnv("HEYGEN_API_KEY", "");
    await expect(getVideo("x")).rejects.toThrow("não está configurada");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
