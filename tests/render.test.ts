import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** O vídeo renderizado na Anam (lib/render.ts), com banco, Anam e R2 falsos. */
const state = vi.hoisted(() => ({ order: null as Record<string, unknown> | null, patches: [] as Record<string, unknown>[] }));
const anam = vi.hoisted(() => ({
  createAvatarVideo: vi.fn(),
  getAvatarVideo: vi.fn(),
  deleteAvatarVideo: vi.fn(),
}));
const media = vi.hoisted(() => ({ copyToBlob: vi.fn() }));
const fal = vi.hoisted(() => ({ falPoll: vi.fn(), startFullBodyVideo: vi.fn() }));

vi.mock("@/db", () => ({
  db: {
    update: () => {
      const q = {
        set: (p: Record<string, unknown>) => {
          state.patches.push(p);
          return q;
        },
        where: () => q,
        returning: () => q,
        then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve([{ id: "p1" }]).then(ok, fail),
      };
      return q;
    },
  },
}));
vi.mock("../src/lib/anam", () => ({ AnamError: class extends Error {}, ...anam }));
vi.mock("../src/lib/media", () => media);
vi.mock("../src/lib/fal", () => ({ FalError: class extends Error {}, falPoll: fal.falPoll }));
vi.mock("../src/lib/full-body", () => ({
  FullBodyError: class FullBodyError extends Error {},
  startFullBodyVideo: fal.startFullBodyVideo,
  VIDEO_MODELS: { omnihuman: "fal-ai/bytedance/omnihuman/v1.5", kling: "fal-ai/kling-video/ai-avatar/v2/standard" },
  videoProvider: (o: { provider?: string }) => (o.provider === "kling" ? "kling" : "omnihuman"),
  videoUrl: (o: { video?: { url?: string } }) => o?.video?.url ?? null,
}));
vi.mock("../src/lib/market", () => ({
  getOrder: async () => state.order,
  hasLiveVideo: (c: { anamAvatarId: string | null }) => Boolean(c.anamAvatarId),
}));

import { renderOutcome, renderSourceKey, startRender, syncRender } from "../src/lib/render";

function order(patch: Record<string, unknown> = {}) {
  return {
    id: "p1",
    kind: "video",
    status: "generating",
    script: { fala: "Oi, gente!" },
    videoAttempts: 2,
    renderJobId: null,
    creator: { licenseActive: true, consentStatus: "accepted", anamAvatarId: "a1", anamVoiceId: "v1", imageUrl: "https://m/r.jpg" },
    ...patch,
  };
}

describe("renderSourceKey", () => {
  it("uma chave por tentativa, fora da pasta dos vídeos finais", () => {
    expect(renderSourceKey("p1", 3)).toBe("renders/p1-v3.mp4");
  });
});

describe("renderOutcome", () => {
  it("espera, termina com o arquivo ou falha", () => {
    expect(renderOutcome({ status: "running" })).toEqual({ kind: "wait" });
    expect(renderOutcome({ status: "completed", content: { available: true, url: "https://a/v.mp4" } })).toEqual({
      kind: "done",
      url: "https://a/v.mp4",
    });
    expect(renderOutcome({ status: "completed", content: { available: false } }).kind).toBe("failed");
    expect(renderOutcome({ status: "failed" }).kind).toBe("failed");
  });
});

describe("vídeo na Anam", () => {
  beforeEach(() => {
    state.patches = [];
    for (const f of [...Object.values(anam), ...Object.values(fal), media.copyToBlob]) f.mockReset();
    anam.deleteAvatarVideo.mockResolvedValue(undefined);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("pede o vídeo com uma chave por tentativa e guarda o trabalho", async () => {
    state.order = order();
    anam.createAvatarVideo.mockResolvedValue({ id: "avv_1", status: "queued" });
    expect(await startRender("p1")).toBe(true);
    expect(anam.createAvatarVideo).toHaveBeenCalledWith({
      script: "Oi, gente!",
      avatarId: "a1",
      voiceId: "v1",
      idempotencyKey: "avatara-p1-v2",
    });
    expect(state.patches).toEqual([{ renderJobId: "avv_1" }]);
  });

  it("se a Anam recusa, o pedido fica para a gravação no navegador", async () => {
    state.order = order();
    anam.createAvatarVideo.mockRejectedValue(new Error("403"));
    expect(await startRender("p1")).toBe(false);
    expect(state.patches).toHaveLength(0);
  });

  it("vídeo pronto: copia o MP4 sem selo para o R2 e apaga a cópia da Anam", async () => {
    state.order = order({ renderJobId: "avv_1" });
    anam.getAvatarVideo.mockResolvedValue({ id: "avv_1", status: "completed", content: { available: true, url: "https://a/v.mp4" } });
    media.copyToBlob.mockResolvedValue("https://m/renders/p1-v2.mp4");
    await syncRender("p1");
    expect(media.copyToBlob).toHaveBeenCalledWith("renders/p1-v2.mp4", "https://a/v.mp4");
    // Ainda não fica pronto: falta a página pôr o selo no arquivo.
    expect(state.patches).toEqual([{ renderSourceKey: "renders/p1-v2.mp4" }]);
    expect(anam.deleteAvatarVideo).toHaveBeenCalledWith("avv_1");
  });

  it("com o MP4 já no R2, não consulta a Anam de novo", async () => {
    state.order = order({ renderJobId: "avv_1", renderSourceKey: "renders/p1-v2.mp4" });
    await syncRender("p1");
    expect(anam.getAvatarVideo).not.toHaveBeenCalled();
    expect(state.patches).toHaveLength(0);
  });

  it("sem a cópia no R2, espera a próxima consulta", async () => {
    state.order = order({ renderJobId: "avv_1" });
    anam.getAvatarVideo.mockResolvedValue({ id: "avv_1", status: "completed", content: { available: true, url: "https://a/v.mp4" } });
    media.copyToBlob.mockResolvedValue(null);
    await syncRender("p1");
    expect(state.patches).toHaveLength(0);
  });

  it("falha na Anam: o pedido vai para falhou, com Tentar de novo", async () => {
    state.order = order({ renderJobId: "avv_1" });
    anam.getAvatarVideo.mockResolvedValue({ id: "avv_1", status: "failed" });
    await syncRender("p1");
    expect(state.patches[0]).toMatchObject({ status: "failed" });
  });

  it("licença pausada: encerra sem consultar a Anam", async () => {
    state.order = order({
      renderJobId: "avv_1",
      creator: { licenseActive: false, consentStatus: "accepted", anamAvatarId: "a1", anamVoiceId: "v1" },
    });
    await syncRender("p1");
    expect(anam.getAvatarVideo).not.toHaveBeenCalled();
    expect(state.patches[0]).toMatchObject({ status: "failed" });
  });

  it("corpo inteiro: a voz e o OmniHuman, com o id da fal marcado", async () => {
    state.order = order({ format: "full_body", provider: "omnihuman", sceneImageUrl: "https://m/scenes/p1.png", creator: { ...order().creator, liveAvatar: { gender: "F" } } });
    fal.startFullBodyVideo.mockResolvedValue("req1");
    expect(await startRender("p1")).toBe(true);
    expect(fal.startFullBodyVideo).toHaveBeenCalledWith({
      orderId: "p1",
      provider: "omnihuman",
      fala: "Oi, gente!",
      sceneImageUrl: "https://m/scenes/p1.png",
      gender: "F",
    });
    expect(anam.createAvatarVideo).not.toHaveBeenCalled();
    expect(state.patches).toEqual([{ renderJobId: "fal:req1" }]);
  });

  it("corpo inteiro sem a cena, ou com erro: falhou, sem gravação no navegador", async () => {
    state.order = order({ format: "full_body", sceneImageUrl: null });
    expect(await startRender("p1")).toBe(false);
    expect(state.patches[0]).toMatchObject({ status: "failed" });

    state.patches = [];
    state.order = order({ format: "full_body", sceneImageUrl: "https://m/s.png" });
    fal.startFullBodyVideo.mockRejectedValue(new Error("fal 500"));
    expect(await startRender("p1")).toBe(false);
    expect(state.patches[0]).toMatchObject({ status: "failed" });
  });

  it("corpo inteiro pronto: o MP4 da fal vai para o R2, sem chamar a Anam", async () => {
    state.order = order({ format: "full_body", renderJobId: "fal:req1" });
    fal.falPoll.mockResolvedValue({ kind: "done", output: { video: { url: "https://fal/v.mp4" } } });
    media.copyToBlob.mockResolvedValue("https://m/renders/p1-v2.mp4");
    await syncRender("p1");
    expect(fal.falPoll).toHaveBeenCalledWith("fal-ai/bytedance/omnihuman/v1.5", "req1");
    expect(state.patches).toEqual([{ renderSourceKey: "renders/p1-v2.mp4" }]);
    expect(anam.getAvatarVideo).not.toHaveBeenCalled();
    expect(anam.deleteAvatarVideo).not.toHaveBeenCalled();
  });

  it("Kling: o pedido vai com o provedor, e o trabalho é conferido no modelo do Kling", async () => {
    state.order = order({ format: "full_body", provider: "kling", sceneImageUrl: "https://m/s.png" });
    fal.startFullBodyVideo.mockResolvedValue("req9");
    expect(await startRender("p1")).toBe(true);
    expect(fal.startFullBodyVideo).toHaveBeenCalledWith(expect.objectContaining({ provider: "kling" }));
    expect(state.patches).toEqual([{ renderJobId: "fal:req9" }]);

    state.patches = [];
    state.order = order({ format: "full_body", provider: "kling", renderJobId: "fal:req9" });
    fal.falPoll.mockResolvedValue({ kind: "done", output: { video: { url: "https://fal/k.mp4" } } });
    media.copyToBlob.mockResolvedValue("https://m/renders/p1-v2.mp4");
    await syncRender("p1");
    expect(fal.falPoll).toHaveBeenCalledWith("fal-ai/kling-video/ai-avatar/v2/standard", "req9");
    expect(state.patches).toEqual([{ renderSourceKey: "renders/p1-v2.mp4" }]);
  });
});
