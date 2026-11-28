import { afterEach, describe, expect, it, vi } from "vitest";
import { callbackToken, verifyHeygenCallback } from "../src/lib/heygen";

describe("aviso da HeyGen (token na URL)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("o token é um HMAC fixo de 32 caracteres por pedido", () => {
    const t = callbackToken("pedido1", "segredo");
    expect(t).toMatch(/^[0-9a-f]{32}$/);
    expect(callbackToken("pedido1", "segredo")).toBe(t);
    expect(callbackToken("pedido2", "segredo")).not.toBe(t);
    expect(callbackToken("pedido1", "outro")).not.toBe(t);
  });

  it("aceita o token certo e recusa o de outro pedido", () => {
    vi.stubEnv("HEYGEN_CALLBACK_SECRET", "segredo");
    expect(verifyHeygenCallback("pedido1", callbackToken("pedido1", "segredo"))).toBe(true);
    expect(verifyHeygenCallback("pedido1", callbackToken("pedido2", "segredo"))).toBe(false);
    expect(verifyHeygenCallback("pedido1", "")).toBe(false);
  });

  it("sem HEYGEN_CALLBACK_SECRET, nenhum aviso é aceito", () => {
    vi.stubEnv("HEYGEN_CALLBACK_SECRET", "");
    expect(verifyHeygenCallback("pedido1", callbackToken("pedido1", ""))).toBe(false);
  });

  it("token com caracteres multibyte é recusado sem lançar erro", () => {
    vi.stubEnv("HEYGEN_CALLBACK_SECRET", "segredo");
    expect(verifyHeygenCallback("pedido1", "é".repeat(32))).toBe(false);
  });
});
