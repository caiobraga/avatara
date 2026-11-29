import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * approveOrder num banco falso de um pedido só. Cobre a chave de idempotência
 * da HeyGen: ela se repete depois de uma resposta incerta (o vídeo pode existir)
 * e muda depois de uma recusa (que também devolve a cota).
 */
const state = vi.hoisted(() => ({
  order: null as null | Record<string, unknown>,
}));

vi.mock("@/db", () => {
  function query(kind: "select" | "update") {
    let patch: Record<string, unknown> = {};
    const run = () => {
      const o = state.order;
      if (!o) return [];
      if (kind === "update") {
        Object.assign(o, patch);
        return [{ id: o.id }];
      }
      return [{ orders: o, creators: o.creator }];
    };
    const q = {
      from: () => q,
      where: () => q,
      returning: () => q,
      innerJoin: () => q,
      set: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, fail),
    };
    return q;
  }
  return { db: { select: () => query("select"), update: () => query("update") } };
});
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({ ctx: { waitUntil: () => {} }, env: {} }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const guard = vi.hoisted(() => ({ takeQuota: vi.fn(), refundQuota: vi.fn() }));
vi.mock("../src/lib/guard", async (orig) => ({
  ...(await orig<typeof import("../src/lib/guard")>()),
  takeQuota: guard.takeQuota,
  refundQuota: guard.refundQuota,
}));

const heygen = vi.hoisted(() => ({ createVideo: vi.fn(), getVideo: vi.fn() }));
vi.mock("../src/lib/heygen", async (orig) => ({
  ...(await orig<typeof import("../src/lib/heygen")>()),
  createVideo: heygen.createVideo,
  getVideo: heygen.getVideo,
}));

import { QuotaError } from "../src/lib/guard";
import { HeyGenError, HeyGenUncertainError } from "../src/lib/heygen";
import { approveOrder } from "../src/lib/market";

const keyOf = (call: number) => (heygen.createVideo.mock.calls[call][0] as { idempotencyKey: string }).idempotencyKey;

describe("approveOrder", () => {
  beforeEach(() => {
    state.order = {
      id: "p1",
      status: "awaiting_creator",
      script: { fala: "Oi, gente!" },
      productName: "Sérum",
      heygenVideoId: null,
      videoAttempts: 0,
      creator: {
        id: "c1",
        handle: "@luna",
        licenseActive: true,
        consentStatus: "accepted",
        heygenAvatarId: "look_1",
        heygenVoiceId: null,
      },
    };
    guard.takeQuota.mockResolvedValue(undefined);
    guard.refundQuota.mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    heygen.createVideo.mockReset();
    heygen.getVideo.mockReset();
    guard.takeQuota.mockReset();
    guard.refundQuota.mockReset();
  });

  it("pede o vídeo, cobra a cota de quem clicou e devolve started", async () => {
    heygen.createVideo.mockResolvedValueOnce("v1");
    await expect(approveOrder("p1", "ip1")).resolves.toBe("started");
    expect(guard.takeQuota).toHaveBeenCalledWith("video", "ip1");
    expect(keyOf(0)).toBe("p1-v1");
    expect(state.order).toMatchObject({ status: "generating", heygenVideoId: "v1" });
  });

  it("depois de uma resposta incerta, repete a mesma chave e não devolve a cota", async () => {
    heygen.createVideo.mockRejectedValueOnce(new HeyGenUncertainError("A HeyGen demorou para responder."));
    await expect(approveOrder("p1", "ip1")).resolves.toEqual({ failed: "A HeyGen demorou para responder." });
    expect(state.order?.status).toBe("failed");
    expect(guard.refundQuota).not.toHaveBeenCalled();

    heygen.createVideo.mockResolvedValueOnce("v1");
    await expect(approveOrder("p1", "ip1")).resolves.toBe("started");
    expect(keyOf(0)).toBe("p1-v1");
    expect(keyOf(1)).toBe("p1-v1");
  });

  it("depois de uma recusa, devolve a cota e a próxima tentativa usa chave nova", async () => {
    heygen.createVideo.mockRejectedValueOnce(new HeyGenError("A HeyGen recusou o pedido."));
    await expect(approveOrder("p1", "ip1")).resolves.toEqual({ failed: "A HeyGen recusou o pedido." });
    expect(guard.refundQuota).toHaveBeenCalledWith("video", "ip1");

    heygen.createVideo.mockResolvedValueOnce("v2");
    await approveOrder("p1", "ip1");
    expect(keyOf(1)).toBe("p1-v2");
  });

  it("sem cota de vídeo, o QuotaError sobe e o pedido fica como estava", async () => {
    guard.takeQuota.mockRejectedValueOnce(new QuotaError("Limite de vídeos de hoje atingido nesta demo."));
    await expect(approveOrder("p1", "ip1")).rejects.toBeInstanceOf(QuotaError);
    expect(state.order?.status).toBe("awaiting_creator");
    expect(heygen.createVideo).not.toHaveBeenCalled();
  });

  it("failed por demora com o vídeo ainda na HeyGen: volta a esperar, sem cota nem vídeo novo", async () => {
    Object.assign(state.order!, { status: "failed", heygenVideoId: "v1", videoAttempts: 1 });
    heygen.getVideo.mockResolvedValueOnce({ state: "running", videoUrl: null, thumbnailUrl: null, failure: null });
    await expect(approveOrder("p1", "ip1")).resolves.toBe("started");
    expect(state.order).toMatchObject({ status: "generating", heygenVideoId: "v1" });
    expect(guard.takeQuota).not.toHaveBeenCalled();
    expect(heygen.createVideo).not.toHaveBeenCalled();
  });

  it("failed com o vídeo antigo falho na HeyGen: pede outro com chave nova", async () => {
    Object.assign(state.order!, { status: "failed", heygenVideoId: "v1", videoAttempts: 1 });
    heygen.getVideo.mockResolvedValueOnce({ state: "failed", videoUrl: null, thumbnailUrl: null, failure: "x" });
    heygen.createVideo.mockResolvedValueOnce("v2");
    await expect(approveOrder("p1", "ip1")).resolves.toBe("started");
    expect(keyOf(0)).toBe("p1-v2");
  });

  it("sem avatar da HeyGen e sem voz, responde failed sem gastar cota", async () => {
    Object.assign(state.order!.creator as object, { heygenAvatarId: null, imageUrl: "https://x/foto.jpg" });
    const outcome = await approveOrder("p1", "ip1");
    expect(outcome).toEqual({ failed: expect.any(String) });
    expect(guard.takeQuota).not.toHaveBeenCalled();
    expect(heygen.createVideo).not.toHaveBeenCalled();
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("com a licença pausada, não pede vídeo nenhum", async () => {
    (state.order!.creator as { licenseActive: boolean }).licenseActive = false;
    await expect(approveOrder("p1", "ip1")).resolves.toBe("unchanged");
    expect(heygen.createVideo).not.toHaveBeenCalled();
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("sem o consentimento em vídeo aceito, não pede vídeo nenhum", async () => {
    (state.order!.creator as { consentStatus: string }).consentStatus = "pending";
    await expect(approveOrder("p1", "ip1")).resolves.toBe("unchanged");
    expect(heygen.createVideo).not.toHaveBeenCalled();
    expect(state.order?.status).toBe("awaiting_creator");
  });
});
