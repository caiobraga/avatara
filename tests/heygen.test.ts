import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVideo, getVideo } from "../src/lib/heygen";

describe("HeyGen v3", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.HEYGEN_API_KEY = "test-key";
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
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
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.heygen.com/v3/videos");
    expect(init.headers["X-Api-Key"]).toBe("test-key");
    expect(init.headers["Idempotency-Key"]).toBe("pedido_1");
    expect(JSON.parse(init.body)).toMatchObject({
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
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      type: "image",
      image: { type: "url", url: "https://x/foto.jpg" },
    });
  });

  it("lê status e falha do vídeo", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "v1", status: "failed", failure_message: "sem créditos" } })),
    );
    expect(await getVideo("v1")).toMatchObject({ status: "failed", failure: "sem créditos", videoUrl: null });
  });

  it("transforma erro da API em mensagem", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "invalid avatar" } }), { status: 400 }),
    );
    await expect(getVideo("x")).rejects.toThrow("invalid avatar");
  });
});
