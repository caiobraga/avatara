import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * approveOrder num banco falso de um pedido só. A aprovação não chama nada de
 * fora: cobra a cota de vídeo e põe o pedido em "gerando", à espera da
 * gravação pelo avatar da Anam na página do pedido (lib/recording.ts).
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

import { QuotaError } from "../src/lib/guard";
import { approveOrder } from "../src/lib/market";

describe("approveOrder", () => {
  beforeEach(() => {
    process.env.ANAM_API_KEY = "test";
    state.order = {
      id: "p1",
      status: "awaiting_creator",
      script: { fala: "Oi, gente!" },
      productName: "Sérum",
      videoAttempts: 0,
      recordingStartedAt: null,
      recordingTokenHash: null,
      recordingClaims: 0,
      creator: {
        id: "c1",
        handle: "@luna",
        licenseActive: true,
        consentStatus: "accepted",
        anamAvatarId: "av_1",
        anamVoiceId: "vo_1",
      },
    };
    guard.takeQuota.mockResolvedValue(undefined);
    guard.refundQuota.mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.ANAM_API_KEY;
    vi.restoreAllMocks();
    guard.takeQuota.mockReset();
    guard.refundQuota.mockReset();
  });

  it("cobra a cota de quem clicou e põe o pedido à espera da gravação", async () => {
    await expect(approveOrder("p1", "ip1")).resolves.toBe("started");
    expect(guard.takeQuota).toHaveBeenCalledWith("video", "ip1");
    expect(state.order).toMatchObject({ status: "generating", videoAttempts: 1, recordingClaims: 0 });
  });

  it("\"Tentar de novo\" depois de uma falha: arquivo novo e as tentativas de gravação zeradas", async () => {
    Object.assign(state.order!, {
      status: "failed",
      statusReason: "A gravação não terminou. Tente de novo.",
      videoAttempts: 1,
      recordingClaims: 3,
      recordingStartedAt: "2026-11-29T10:00:00.000Z",
      recordingTokenHash: "abc",
    });
    await expect(approveOrder("p1", "ip1")).resolves.toBe("started");
    expect(state.order).toMatchObject({
      status: "generating",
      statusReason: null,
      videoAttempts: 2,
      recordingClaims: 0,
      recordingStartedAt: null,
      recordingTokenHash: null,
    });
  });

  it("sem cota de vídeo, o QuotaError sobe e o pedido fica como estava", async () => {
    guard.takeQuota.mockRejectedValueOnce(new QuotaError("Limite de vídeos de hoje atingido nesta demo."));
    await expect(approveOrder("p1", "ip1")).rejects.toBeInstanceOf(QuotaError);
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("sem o avatar realista, responde failed sem gastar cota nem mudar o pedido", async () => {
    (state.order!.creator as { anamAvatarId: string | null }).anamAvatarId = null;
    await expect(approveOrder("p1", "ip1")).resolves.toEqual({ failed: expect.any(String) });
    expect(guard.takeQuota).not.toHaveBeenCalled();
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("sem a Anam configurada, também não aprova", async () => {
    delete process.env.ANAM_API_KEY;
    await expect(approveOrder("p1", "ip1")).resolves.toEqual({ failed: expect.any(String) });
    expect(guard.takeQuota).not.toHaveBeenCalled();
  });

  it("com a licença pausada, não muda nada", async () => {
    (state.order!.creator as { licenseActive: boolean }).licenseActive = false;
    await expect(approveOrder("p1", "ip1")).resolves.toBe("unchanged");
    expect(guard.takeQuota).not.toHaveBeenCalled();
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("sem o consentimento em vídeo aceito, não muda nada", async () => {
    (state.order!.creator as { consentStatus: string }).consentStatus = "pending";
    await expect(approveOrder("p1", "ip1")).resolves.toBe("unchanged");
    expect(state.order?.status).toBe("awaiting_creator");
  });
});
