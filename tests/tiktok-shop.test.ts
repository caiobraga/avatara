import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeUrl, openToken, priceToCents, sealToken, signRequest, tiktokShopConfigured } from "../src/lib/tiktok-shop";

describe("signRequest", () => {
  it("segue a regra da Open API: caminho, query em ordem, corpo, entre dois segredos", () => {
    const sign = signRequest({
      path: "/product/202502/products/search",
      query: { timestamp: "1700000000", app_key: "abc", shop_cipher: "C1", page_size: "12", sign: "x", access_token: "y" },
      body: '{"status":"ACTIVATE"}',
      secret: "s3cret",
    });
    const text =
      "s3cret/product/202502/products/searchapp_keyabcpage_size12shop_cipherC1timestamp1700000000" +
      '{"status":"ACTIVATE"}s3cret';
    expect(sign).toBe(crypto.createHmac("sha256", "s3cret").update(text).digest("hex"));
  });
  it("ignora o corpo em multipart/form-data", () => {
    const a = signRequest({ path: "/p", query: { a: "1" }, body: "BODY", secret: "k", multipart: true });
    const b = signRequest({ path: "/p", query: { a: "1" }, secret: "k" });
    expect(a).toBe(b);
  });
});

describe("priceToCents", () => {
  it("lê o preço em reais e recusa outra moeda", () => {
    expect(priceToCents("29.90", "BRL")).toBe(2990);
    expect(priceToCents("29.90", "USD")).toBeNull();
    expect(priceToCents("abc", "BRL")).toBeNull();
    expect(priceToCents(undefined, "BRL")).toBeNull();
  });
});

describe("tokens guardados", () => {
  it("cifra e decifra; um token alterado não abre", () => {
    const sealed = sealToken("token-da-loja", "pedido-1");
    expect(sealed).not.toContain("token-da-loja");
    expect(openToken(sealed, "pedido-1")).toBe("token-da-loja");
    const [iv, tag, data] = sealed.split(".");
    const flipped = Buffer.from(data, "base64url");
    flipped[0] ^= 1;
    expect(() => openToken([iv, tag, flipped.toString("base64url")].join("."), "pedido-1")).toThrow();
  });
  it("um token de um pedido não abre em outro", () => {
    expect(() => openToken(sealToken("token-da-loja", "pedido-1"), "pedido-2")).toThrow();
  });
});

describe("configuração", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("sem as três variáveis, não está configurado e não monta o link", () => {
    vi.stubEnv("TIKTOK_SHOP_APP_KEY", "");
    expect(tiktokShopConfigured()).toBe(false);
    expect(() => authorizeUrl("x")).toThrow();
  });
  it("com as variáveis, o link leva o service_id e o state", () => {
    vi.stubEnv("TIKTOK_SHOP_APP_KEY", "k");
    vi.stubEnv("TIKTOK_SHOP_APP_SECRET", "s");
    vi.stubEnv("TIKTOK_SHOP_SERVICE_ID", "123");
    const url = new URL(authorizeUrl("pedido.abc"));
    expect(url.origin).toBe("https://services.tiktokshop.com");
    expect(url.pathname).toBe("/open/authorize");
    expect(url.searchParams.get("service_id")).toBe("123");
    expect(url.searchParams.get("state")).toBe("pedido.abc");
  });
});
