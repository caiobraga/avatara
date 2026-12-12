import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AbacatePayError,
  checkoutExternalId,
  checkoutPlan,
  checkPix,
  createCheckout,
  createPix,
  createProduct,
  getCheckout,
  orderIdFromCheckout,
} from "../src/lib/abacatepay";

const GENERIC = "O Pix está fora do ar agora. Tente de novo em alguns instantes.";

describe("cliente da AbacatePay", () => {
  const fetchMock = vi.fn<typeof fetch>();
  const pixInput = {
    amountCents: 14900,
    description: "Avatara: vídeo de Sérum",
    expiresInSeconds: 86400,
    externalId: "p1-1",
    chargeId: "p1",
  };
  beforeEach(() => {
    vi.stubEnv("ABACATEPAY_API_KEY", "abc_dev_test");
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("cria o Pix em centavos, com a chave e prazo de resposta", async () => {
    const charge = { id: "pix_1", amount: 14900, status: "PENDING", devMode: true, brCode: "x", brCodeBase64: "y", expiresAt: "z" };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: charge, success: true, error: null })));
    await expect(createPix(pixInput)).resolves.toEqual(charge);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.abacatepay.com/v2/transparents/create");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer abc_dev_test");
    expect(init?.signal).toBeDefined();
    expect(JSON.parse(String(init?.body))).toMatchObject({
      method: "PIX",
      data: { amount: 14900, externalId: "p1-1", metadata: { chargeId: "p1" } },
    });
  });

  it("codifica o id do Pix na consulta", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "a/b", status: "PAID", expiresAt: "z" }, success: true, error: null })),
    );
    await checkPix("a/b");
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.abacatepay.com/v2/transparents/check?id=a%2Fb");
  });

  it("erro da API vira a nossa mensagem, sem o texto original", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ data: null, success: false, error: "Invalid API key abc_dev_test" }), { status: 401 }),
    );
    const err = await createPix(pixInput).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AbacatePayError);
    expect((err as Error).message).toBe(GENERIC);
  });

  it("falha de rede ou tempo esgotado vira AbacatePayError", async () => {
    fetchMock.mockRejectedValue(new DOMException("The operation timed out.", "TimeoutError"));
    await expect(checkPix("pix_1")).rejects.toThrow(GENERIC);
  });

  it("sem chave configurada, recusa sem chamar a API", async () => {
    vi.stubEnv("ABACATEPAY_API_KEY", "");
    await expect(checkPix("pix_1")).rejects.toBeInstanceOf(AbacatePayError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cria o produto do pedido em centavos, em reais", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { id: "prod_1" }, success: true, error: null })));
    await expect(createProduct({ externalId: "p1-14900-x", name: "Avatara: vídeo de Sérum", priceCents: 14900 })).resolves.toEqual({
      id: "prod_1",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.abacatepay.com/v2/products/create");
    expect(JSON.parse(String(init?.body))).toEqual({
      externalId: "p1-14900-x",
      name: "Avatara: vídeo de Sérum",
      price: 14900,
      currency: "BRL",
    });
  });

  it("abre o checkout com cartão em parcelas e boleto, e volta para o pedido", async () => {
    const bill = { id: "bill_1", url: "https://app.abacatepay.com/pay/bill_1", amount: 14900, paidAmount: null, status: "PENDING", devMode: true, externalId: "p1-14900" };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: bill, success: true, error: null })));
    await expect(
      createCheckout({ productId: "prod_1", externalId: "p1-14900", amountCents: 14900, returnUrl: "https://x.test/pedidos/p1", chargeId: "p1" }),
    ).resolves.toEqual(bill);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.abacatepay.com/v2/checkouts/create");
    expect(JSON.parse(String(init?.body))).toEqual({
      items: [{ id: "prod_1", quantity: 1 }],
      externalId: "p1-14900",
      methods: ["CARD", "BOLETO"],
      card: { maxInstallments: 12 },
      returnUrl: "https://x.test/pedidos/p1",
      completionUrl: "https://x.test/pedidos/p1",
      metadata: { chargeId: "p1" },
    });
  });

  it("uma falha no checkout fala do cartão, não do Pix", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: null, success: false, error: "CHECKOUT:READ" }), { status: 403 }));
    await expect(getCheckout("bill_1")).rejects.toThrow("O pagamento com cartão ou boleto está fora do ar agora.");
    await expect(getCheckout("bill_1")).rejects.toBeInstanceOf(AbacatePayError);
  });

  it("as parcelas seguem o mínimo de R$ 10,00 cada, até 12x; boleto a partir de R$ 3,00", () => {
    expect(checkoutPlan(100)).toEqual({ methods: ["CARD"], maxInstallments: 1 });
    expect(checkoutPlan(299)).toEqual({ methods: ["CARD"], maxInstallments: 1 });
    expect(checkoutPlan(300)).toEqual({ methods: ["CARD", "BOLETO"], maxInstallments: 1 });
    expect(checkoutPlan(2999)).toEqual({ methods: ["CARD", "BOLETO"], maxInstallments: 2 });
    expect(checkoutPlan(3000).maxInstallments).toBe(3);
    expect(checkoutPlan(1_000_000).maxInstallments).toBe(12);
  });

  it("o externalId do checkout leva ao pedido, mesmo com hífen no id", () => {
    expect(checkoutExternalId("a-b_c", 14900)).toBe("a-b_c-14900");
    expect(orderIdFromCheckout("a-b_c-14900")).toBe("a-b_c");
    expect(orderIdFromCheckout("sem-numero-x")).toBeNull();
    expect(orderIdFromCheckout(null)).toBeNull();
  });
});
