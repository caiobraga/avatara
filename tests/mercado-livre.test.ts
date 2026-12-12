import { afterEach, describe, expect, it, vi } from "vitest";
import {
  authorizeUrl,
  exchangeCode,
  MercadoLivreError,
  mercadoLivreConfigured,
  openToken,
  priceToCents,
  sealToken,
  searchActiveProducts,
  toShopProduct,
  toTokenSet,
} from "../src/lib/mercado-livre";

function configure() {
  vi.stubEnv("ML_CLIENT_ID", "123");
  vi.stubEnv("ML_CLIENT_SECRET", "s3cret");
  vi.stubEnv("APP_URL", "https://avatara.example/");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("configuração", () => {
  it("sem as duas variáveis, não está configurado e não monta o link", () => {
    vi.stubEnv("ML_CLIENT_ID", "");
    vi.stubEnv("ML_CLIENT_SECRET", "");
    expect(mercadoLivreConfigured()).toBe(false);
    expect(() => authorizeUrl("x")).toThrow(MercadoLivreError);
  });
  it("o link leva o client_id, a URL de retorno fixa e o state", () => {
    configure();
    const url = new URL(authorizeUrl("pedido.abc"));
    expect(url.origin).toBe("https://auth.mercadolivre.com.br");
    expect(url.pathname).toBe("/authorization");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("123");
    expect(url.searchParams.get("redirect_uri")).toBe("https://avatara.example/api/mercado-livre/callback");
    expect(url.searchParams.get("state")).toBe("pedido.abc");
  });
});

describe("toTokenSet", () => {
  it("lê a resposta do /oauth/token", () => {
    const t = toTokenSet({ access_token: "A", refresh_token: "R", expires_in: 21600, user_id: 987 }, 1000);
    expect(t).toEqual({
      accessToken: "A",
      accessTokenExpiresAt: 1000 + 21600,
      refreshToken: "R",
      refreshTokenExpiresAt: 1000 + 180 * 86_400,
      userId: "987",
    });
  });
  it("sem refresh_token ou sem vendedor, recusa", () => {
    expect(() => toTokenSet({ access_token: "A", user_id: 1 })).toThrow(MercadoLivreError);
    expect(() => toTokenSet({ access_token: "A", refresh_token: "R" })).toThrow(MercadoLivreError);
  });
});

describe("produtos", () => {
  it("lê o preço em reais e recusa outra moeda", () => {
    expect(priceToCents(29.9, "BRL")).toBe(2990);
    expect(priceToCents(29.9, "ARS")).toBeNull();
    expect(priceToCents("abc", "BRL")).toBeNull();
  });
  it("lê um item do multiget e só aceita link do Mercado Livre", () => {
    const body = { id: "MLB1", title: " Garrafa ", price: 59, currency_id: "BRL", status: "active" };
    expect(toShopProduct({ code: 200, body: { ...body, permalink: "https://produto.mercadolivre.com.br/MLB-1-garrafa" } })).toEqual({
      id: "MLB1",
      title: "Garrafa",
      priceCents: 5900,
      url: "https://produto.mercadolivre.com.br/MLB-1-garrafa",
    });
    expect(toShopProduct({ code: 200, body: { ...body, permalink: "https://golpe.example/MLB1" } })?.url).toBeNull();
    expect(toShopProduct({ code: 200, body: { ...body, permalink: "javascript:alert(1)" } })?.url).toBeNull();
  });
  it("ignora item com erro, pausado ou sem título", () => {
    expect(toShopProduct({ code: 404, body: { id: "MLB1", title: "x" } })).toBeNull();
    expect(toShopProduct({ code: 200, body: { id: "MLB1", title: "x", status: "paused" } })).toBeNull();
    expect(toShopProduct({ code: 200, body: { id: "MLB1" } })).toBeNull();
    expect(toShopProduct(null)).toBeNull();
  });
});

describe("chamadas", () => {
  it("troca o código por tokens com a mesma URL de retorno", async () => {
    configure();
    const fetchMock = vi.fn(async () =>
      Response.json({ access_token: "A", refresh_token: "R", expires_in: 21600, user_id: 5 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const t = await exchangeCode("TG-1");
    expect(t.userId).toBe("5");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("https://api.mercadolibre.com/oauth/token");
    const form = new URLSearchParams(String(init.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("TG-1");
    expect(form.get("client_id")).toBe("123");
    expect(form.get("client_secret")).toBe("s3cret");
    expect(form.get("redirect_uri")).toBe("https://avatara.example/api/mercado-livre/callback");
  });
  it("um código vencido vira um pedido para conectar de novo", async () => {
    configure();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "invalid_grant", message: "x" }, { status: 400 })));
    await expect(exchangeCode("TG-1")).rejects.toThrow(/Conecte a loja de novo/);
  });
  it("busca os anúncios ativos e depois os detalhes, com o token", async () => {
    const fetchMock = vi.fn(async (url: URL) => {
      if (url.pathname === "/users/5/items/search") return Response.json({ results: ["MLB1", "MLB2", "x; drop"] });
      return Response.json([
        { code: 200, body: { id: "MLB1", title: "Um", price: 10, currency_id: "BRL", status: "active" } },
        { code: 404, body: { error: "not_found" } },
      ]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const found = await searchActiveProducts("TOKEN", "5");
    expect(found).toEqual([{ id: "MLB1", title: "Um", priceCents: 1000, url: null }]);
    const [searchUrl, searchInit] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(searchUrl.searchParams.get("status")).toBe("active");
    expect((searchInit.headers as Record<string, string>).authorization).toBe("Bearer TOKEN");
    const [itemsUrl] = fetchMock.mock.calls[1] as unknown as [URL];
    expect(itemsUrl.searchParams.get("ids")).toBe("MLB1,MLB2");
  });
});

describe("tokens guardados", () => {
  it("cifra e decifra; um token de um pedido não abre em outro", () => {
    const sealed = sealToken("token-da-loja", "pedido-1");
    expect(sealed).not.toContain("token-da-loja");
    expect(openToken(sealed, "pedido-1")).toBe("token-da-loja");
    expect(() => openToken(sealed, "pedido-2")).toThrow();
  });
});
