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
    checkoutId?: string | null;
    checkoutAmountCents?: number | null;
    statusReason?: string;
  },
  autoApprove: false,
  demo: false,
}));
const waitUntil = vi.hoisted(() => vi.fn());

vi.mock("@/db", async () => {
  // Os valores do WHERE (o compare-and-set de markOrderPaid confere o valor pago no próprio UPDATE).
  const { SQLiteSyncDialect } = await import("drizzle-orm/sqlite-core");
  const dialect = new SQLiteSyncDialect();
  function query(kind: "select" | "update") {
    let joined = false;
    let patch: Record<string, unknown> = {};
    let params: unknown[] = [];
    const run = () => {
      const o = state.order;
      if (kind === "update") {
        // setStatus de markOrderPaid só sai de "awaiting_payment".
        if (!o || o.status !== "awaiting_payment") return [];
        const paying = patch.status === "awaiting_creator";
        if (paying && params.some((v) => typeof v === "number" && v !== o.amountCents)) return [];
        if (paying && params.some((v) => typeof v === "string" && v.startsWith("pix_") && v !== o.pixId)) return [];
        // O checkout precisa ser o atual e do valor de agora (checkout_amount_cents = amount_cents).
        const bill = params.some((v) => typeof v === "string" && v.startsWith("bill_"));
        if (paying && params.some((v) => typeof v === "string" && v.startsWith("bill_") && v !== o.checkoutId)) return [];
        if (paying && bill && o.checkoutAmountCents !== o.amountCents) return [];
        Object.assign(o, patch);
        return [{ id: o.id }];
      }
      if (!o) return [];
      return joined
        ? [{ orders: o, creators: { id: "c1", autoApprove: state.autoApprove, licenseActive: true, demo: state.demo } }]
        : [
            {
              amount: o.amountCents,
              status: o.status,
              id: o.id,
              pixId: o.pixId,
              checkoutId: o.checkoutId,
              checkoutAmount: o.checkoutAmountCents,
            },
          ];
    };
    const q = {
      from: () => q,
      where: (cond: Parameters<typeof dialect.sqlToQuery>[0]) => {
        if (cond) params = dialect.sqlToQuery(cond).params;
        return q;
      },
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

import { canEditSpeech, earnedShareCents, liveProductsOpen, markOrderPaid, markPixPaid } from "../src/lib/market";

describe("markOrderPaid", () => {
  beforeEach(() => {
    state.order = { id: "p1", amountCents: 14900, status: "awaiting_payment", paidAt: null, pixId: "pix_1" };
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

  it("Pix antigo (trocado numa edição) não paga o pedido e deixa o aviso de devolução", async () => {
    state.order = { ...state.order!, pixId: "pix_novo" };
    await expect(markOrderPaid("p1", 14900, "pix_antigo")).resolves.toBe(false);
    expect(state.order?.status).toBe("awaiting_payment");
    expect(state.order?.statusReason).toContain("Vamos devolver");
  });

  it("Pix pago depois do cancelamento fica registrado, sem mudar o pedido", async () => {
    state.order = { ...state.order!, status: "cancelled" };
    await expect(markOrderPaid("p1", 14900)).resolves.toBe(false);
    expect(state.order?.status).toBe("cancelled");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("pix.paid_not_applied"));
  });

  it("cartão ou boleto do checkout atual, com o valor certo, paga o pedido", async () => {
    state.order = { ...state.order!, checkoutId: "bill_1", checkoutAmountCents: 14900 };
    await expect(markOrderPaid("p1", 14900, undefined, "bill_1")).resolves.toBe(true);
    expect(state.order?.status).toBe("awaiting_creator");
  });

  it("checkout aberto antes de uma edição de preço não paga o pedido e deixa o aviso de devolução", async () => {
    state.order = { ...state.order!, amountCents: 19900, checkoutId: "bill_1", checkoutAmountCents: 14900 };
    await expect(markOrderPaid("p1", undefined, undefined, "bill_1")).resolves.toBe(false);
    expect(state.order?.status).toBe("awaiting_payment");
    expect(state.order?.statusReason).toContain("cartão ou boleto de antes da edição");
  });

  it("um checkout que não é o do pedido não paga", async () => {
    state.order = { ...state.order!, checkoutId: "bill_novo", checkoutAmountCents: 14900 };
    await expect(markOrderPaid("p1", 14900, undefined, "bill_velho")).resolves.toBe(false);
    expect(state.order?.status).toBe("awaiting_payment");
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

  it("markPixPaid sem chargeId acha o pedido pelo id do Pix", async () => {
    await expect(markPixPaid({ pixId: "pix_1", amountCents: 14900 })).resolves.toEqual({
      matched: true,
      changed: true,
    });
    expect(state.order?.status).toBe("awaiting_creator");
  });
});

describe("live: ganho e produtos", () => {
  it("o ganho de uma live é a parte dos minutos usados", () => {
    const live = { kind: "live" as const, creatorShareCents: 12000, billedMinutes: 30, liveUsedSeconds: 900 };
    expect(earnedShareCents(live)).toBe(6000);
    expect(earnedShareCents({ ...live, liveUsedSeconds: 5000 })).toBe(12000);
    expect(earnedShareCents({ ...live, kind: "video" as const })).toBe(12000);
  });

  it("os produtos mudam só até o criador aprovar, salvo no uso próprio", () => {
    expect(liveProductsOpen({ selfUse: false, status: "awaiting_creator" })).toBe(true);
    expect(liveProductsOpen({ selfUse: false, status: "ready" })).toBe(false);
    expect(liveProductsOpen({ selfUse: true, status: "ready" })).toBe(true);
    expect(liveProductsOpen({ selfUse: true, status: "rejected" })).toBe(false);
  });
});

describe("mudar a fala", () => {
  const ready = {
    kind: "video" as const,
    status: "ready" as const,
    selfUse: true,
    format: "head" as const,
    script: { fala: "Oi" } as never,
  };
  it("só o vídeo pronto, de rosto, que o criador pediu para si", () => {
    expect(canEditSpeech(ready)).toBe(true);
    expect(canEditSpeech({ ...ready, selfUse: false })).toBe(false);
    expect(canEditSpeech({ ...ready, status: "awaiting_payment" as const })).toBe(false);
    expect(canEditSpeech({ ...ready, format: "full_body" as const })).toBe(false);
    expect(canEditSpeech({ ...ready, kind: "live" as const })).toBe(false);
    expect(canEditSpeech({ ...ready, script: null })).toBe(false);
  });
});
