import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Um pedido só, num banco falso. Cobre o que markOrderPaid faz: lê o valor,
 * muda o status com compare-and-set e lê o pedido com o criador.
 * O pedido falso não tem roteiro, então a autoaprovação em segundo plano para
 * logo no início de approveOrder, sem abrir a gravação.
 */
const state = vi.hoisted(() => ({
  order: null as null | {
    id: string;
    amountCents: number;
    status: string;
    paidAt: string | null;
    selfUse?: boolean;
    pixId?: string | null;
  },
  autoApprove: false,
  demo: false,
}));
const waitUntil = vi.hoisted(() => vi.fn());

vi.mock("@/db", () => {
  function query(kind: "select" | "update") {
    let joined = false;
    let patch: Record<string, unknown> = {};
    const run = () => {
      const o = state.order;
      if (kind === "update") {
        // setStatus de markOrderPaid só sai de "awaiting_payment".
        if (!o || o.status !== "awaiting_payment") return [];
        Object.assign(o, patch);
        return [{ id: o.id }];
      }
      if (!o) return [];
      return joined
        ? [{ orders: o, creators: { id: "c1", autoApprove: state.autoApprove, licenseActive: true, demo: state.demo } }]
        : [{ amount: o.amountCents, status: o.status, id: o.id, pixId: o.pixId ?? null }];
    };
    const q = {
      from: () => q,
      where: () => q,
      returning: () => q,
      innerJoin: () => {
        joined = true;
        return q;
      },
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
  getCloudflareContext: () => ({ ctx: { waitUntil }, env: {} }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { markOrderPaid, markPixPaid } from "../src/lib/market";

describe("markOrderPaid", () => {
  beforeEach(() => {
    state.order = { id: "p1", amountCents: 14900, status: "awaiting_payment", paidAt: null };
    state.autoApprove = false;
    state.demo = false;
    waitUntil.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("Pix com valor diferente do pedido não muda nada", async () => {
    await expect(markOrderPaid("p1", 100)).resolves.toBe(false);
    expect(state.order?.status).toBe("awaiting_payment");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("pix.amount_mismatch"));
  });

  it("Pix com o valor certo passa o pedido para o criador aprovar", async () => {
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(true);
    expect(state.order?.status).toBe("awaiting_creator");
    expect(state.order?.paidAt).toEqual(expect.any(String));
    // Sem autoaprovação, nada segue em segundo plano: o criador aprova na página dele.
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("com autoaprovação, confirma o Pix sem esperar o vídeo", async () => {
    state.autoApprove = true;
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(true);
    expect(state.order?.status).toBe("awaiting_creator");
    expect(waitUntil).toHaveBeenCalledTimes(1);
    expect(waitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
  });

  it("uso próprio de um avatar real segue direto para a gravação", async () => {
    state.order!.selfUse = true;
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(true);
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it("uso próprio num avatar de demonstração não se aprova sozinho", async () => {
    state.order!.selfUse = true;
    state.demo = true;
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(true);
    expect(state.order?.status).toBe("awaiting_creator");
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it("é idempotente: o segundo aviso do mesmo Pix devolve false", async () => {
    await markOrderPaid("p1", 14900);
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(false);
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("pedido que não existe devolve false", async () => {
    state.order = null;
    await expect(markOrderPaid("nada", 14900)).resolves.toBe(false);
  });

  it("Pix pago de pedido bloqueado não muda nada e deixa rastro", async () => {
    state.order!.status = "blocked";
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(false);
    expect(state.order?.status).toBe("blocked");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("pix.paid_not_applied"));
  });

  it("markPixPaid com o chargeId e o Pix gravado no pedido marca como pago", async () => {
    state.order!.pixId = "pix_1";
    await expect(markPixPaid({ pixId: "pix_1", chargeId: "p1", amountCents: 14900 })).resolves.toEqual({
      matched: true,
      changed: true,
    });
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("markPixPaid aceita um Pix antigo do mesmo pedido (trocado perto de vencer)", async () => {
    state.order!.pixId = "pix_novo";
    await expect(markPixPaid({ pixId: "pix_antigo", chargeId: "p1", amountCents: 14900 })).resolves.toEqual({
      matched: true,
      changed: true,
    });
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("markPixPaid sem chargeId acha o pedido pelo id do Pix", async () => {
    await expect(markPixPaid({ pixId: "pix_1", amountCents: 14900 })).resolves.toEqual({
      matched: true,
      changed: true,
    });
    expect(state.order?.status).toBe("awaiting_creator");
  });
});
