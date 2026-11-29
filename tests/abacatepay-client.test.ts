import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AbacatePayError, checkPix, createPix } from "../src/lib/abacatepay";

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
});
