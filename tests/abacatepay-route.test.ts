import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { markPixPaid, markCheckoutPaid } = vi.hoisted(() => ({ markPixPaid: vi.fn(), markCheckoutPaid: vi.fn() }));
vi.mock("@/lib/market", () => ({ markPixPaid, markCheckoutPaid }));

import { POST } from "../src/app/api/webhooks/abacatepay/route";

// Chave pública publicada pela AbacatePay (a mesma de src/lib/abacatepay.ts).
const PUBLIC_KEY =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";
const sign = (b: string) => crypto.createHmac("sha256", PUBLIC_KEY).update(b).digest("base64");

function webhook(body: string, opts: { secret?: string; signature?: string } = {}) {
  return new Request("https://avatara.test/api/webhooks/abacatepay", {
    method: "POST",
    body,
    headers: {
      "x-webhook-secret": opts.secret ?? "s3",
      "x-webhook-signature": opts.signature ?? sign(body),
    },
  });
}

const completed = JSON.stringify({
  event: "transparent.completed",
  data: { transparent: { id: "pix_1", amount: 14900, metadata: { chargeId: "pedido1" } } },
});

describe("POST /api/webhooks/abacatepay", () => {
  beforeEach(() => {
    vi.stubEnv("ABACATEPAY_WEBHOOK_SECRET", "s3");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    markPixPaid.mockReset();
    markCheckoutPaid.mockReset();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("marca o pedido como pago com o valor do Pix", async () => {
    markPixPaid.mockResolvedValue({ matched: true, changed: true });
    const res = await POST(webhook(completed));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, matched: true, changed: true });
    expect(markPixPaid).toHaveBeenCalledWith({ pixId: "pix_1", chargeId: "pedido1", amountCents: 14900 });
  });

  it("sem metadata.chargeId, manda o id do Pix para achar o pedido", async () => {
    markPixPaid.mockResolvedValue({ matched: true, changed: true });
    const body = JSON.stringify({
      event: "transparent.completed",
      data: { transparent: { id: "pix_1", amount: 14900 } },
    });
    const res = await POST(webhook(body));
    expect(res.status).toBe(200);
    expect(markPixPaid).toHaveBeenCalledWith({ pixId: "pix_1", chargeId: undefined, amountCents: 14900 });
  });

  it("sem o valor do Pix, não marca o pedido como pago e deixa rastro", async () => {
    const body = JSON.stringify({
      event: "transparent.completed",
      data: { transparent: { id: "pix_1", metadata: { chargeId: "pedido1" } } },
    });
    const res = await POST(webhook(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, ignored: "transparent.completed" });
    expect(markPixPaid).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("abacatepay.webhook_no_amount"));
  });

  it("valor que não é número conta como sem valor", async () => {
    const body = JSON.stringify({
      event: "transparent.completed",
      data: { transparent: { id: "pix_1", amount: "14900", metadata: { chargeId: "pedido1" } } },
    });
    expect((await POST(webhook(body))).status).toBe(200);
    expect(markPixPaid).not.toHaveBeenCalled();
  });

  it("recusa assinatura errada sem tocar no pedido", async () => {
    const res = await POST(webhook(completed, { signature: sign("{}") }));
    expect(res.status).toBe(401);
    expect(markPixPaid).not.toHaveBeenCalled();
  });

  it("recusa segredo errado", async () => {
    const res = await POST(webhook(completed, { secret: "outro" }));
    expect(res.status).toBe(401);
    expect(markPixPaid).not.toHaveBeenCalled();
  });

  it("sem segredo configurado, recusa tudo", async () => {
    vi.stubEnv("ABACATEPAY_WEBHOOK_SECRET", "");
    expect((await POST(webhook(completed))).status).toBe(401);
    expect(markPixPaid).not.toHaveBeenCalled();
  });

  it("JSON inválido com assinatura certa dá 400", async () => {
    expect((await POST(webhook("{nao-json"))).status).toBe(400);
  });

  it("ignora outros eventos", async () => {
    const body = JSON.stringify({ event: "transparent.refunded", data: {} });
    const res = await POST(webhook(body));
    expect(await res.json()).toEqual({ received: true, ignored: "transparent.refunded" });
    expect(markPixPaid).not.toHaveBeenCalled();
  });

  it("checkout pago (cartão ou boleto): marca o pedido com o valor pago e o externalId", async () => {
    markCheckoutPaid.mockResolvedValue({ matched: true, changed: true });
    vi.spyOn(console, "info").mockImplementation(() => {});
    const body = JSON.stringify({
      event: "checkout.completed",
      data: {
        checkout: { id: "bill_1", amount: 14900, paidAmount: 14900, externalId: "pedido1-14900", metadata: null },
        payerInformation: { method: "CARD", CARD: { number: "4242", brand: "VISA" } },
      },
    });
    const res = await POST(webhook(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, matched: true, changed: true });
    expect(markCheckoutPaid).toHaveBeenCalledWith({
      checkoutId: "bill_1",
      chargeId: undefined,
      externalId: "pedido1-14900",
      amountCents: 14900,
    });
    expect(markPixPaid).not.toHaveBeenCalled();
  });

  it("checkout sem valor nenhum: não marca como pago", async () => {
    const body = JSON.stringify({ event: "checkout.completed", data: { checkout: { id: "bill_1" } } });
    const res = await POST(webhook(body));
    expect(await res.json()).toEqual({ received: true, ignored: "checkout.completed" });
    expect(markCheckoutPaid).not.toHaveBeenCalled();
  });

  it("checkout com assinatura errada: 401 e nada muda", async () => {
    const body = JSON.stringify({ event: "checkout.completed", data: { checkout: { id: "bill_1", amount: 14900 } } });
    const res = await POST(webhook(body, { signature: sign("outro corpo") }));
    expect(res.status).toBe(401);
    expect(markCheckoutPaid).not.toHaveBeenCalled();
  });
});
