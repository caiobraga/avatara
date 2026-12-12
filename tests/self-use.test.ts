import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Uso próprio (preço reduzido, sem aprovação) só para o criador de verdade:
 * createOrder recusa num avatar de demonstração antes de gastar o roteiro.
 */
const state = vi.hoisted(() => ({ creator: null as null | Record<string, unknown> }));

vi.mock("@/db", () => {
  const select = () => {
    const q = {
      from: () => q,
      where: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(state.creator ? [state.creator] : []).then(ok, fail),
    };
    return q;
  };
  return { db: { select } };
});
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ ctx: { waitUntil: () => {} }, env: {} }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const script = vi.hoisted(() => ({ generateScript: vi.fn() }));
vi.mock("../src/lib/script", async (orig) => ({
  ...(await orig<typeof import("../src/lib/script")>()),
  generateScript: script.generateScript,
}));

import { createOrder, UnavailableError } from "../src/lib/market";

const input = {
  creatorId: "demo-luna",
  sellerName: "Loja",
  marketplace: "shopee" as const,
  productName: "Sérum",
  productUrl: null,
  productPriceCents: null,
  productDetails: "Um sérum leve para o dia a dia.",
  provider: "anam" as const,
};

afterEach(() => vi.clearAllMocks());

describe("createOrder com uso próprio", () => {
  it("recusa num avatar de demonstração, sem gerar roteiro", async () => {
    state.creator = { id: "demo-luna", demo: true, licenseActive: true, consentStatus: "accepted", priceCents: 4900 };
    const out = createOrder({ ...input, selfUse: true });
    await expect(out).rejects.toBeInstanceOf(UnavailableError);
    await expect(out).rejects.toThrow("demonstração");
    expect(script.generateScript).not.toHaveBeenCalled();
  });

  it("num avatar real, a recusa por demo não acontece (segue para as outras conferências)", async () => {
    state.creator = { id: "c1", demo: false, licenseActive: true, consentStatus: "pending", priceCents: 4900 };
    await expect(createOrder({ ...input, creatorId: "c1", selfUse: true })).rejects.toThrow("consentimento");
  });
});
