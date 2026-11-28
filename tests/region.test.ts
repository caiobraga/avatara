import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const req = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  cfCountry: undefined as string | undefined,
  header: {} as Record<string, string>,
}));
const { getRates } = vi.hoisted(() => ({ getRates: vi.fn() }));

vi.mock("next/headers", () => ({
  headers: async () => new Headers(req.header),
  cookies: async () => ({ get: () => (req.cookie ? { value: req.cookie } : undefined) }),
}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ cf: { country: req.cfCountry } }) }));
vi.mock("../src/lib/currency", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/currency")>()),
  getRates,
}));

import { getRegion, moneyFormatter } from "../src/lib/region";

describe("região do visitante", () => {
  beforeEach(() => {
    req.cookie = undefined;
    req.cfCountry = undefined;
    req.header = {};
  });
  afterEach(() => getRates.mockReset());

  it("a moeda escolhida à mão (cookie) vale sobre o país", async () => {
    req.cookie = "EUR";
    req.cfCountry = "US";
    expect(await getRegion()).toEqual({ country: "US", currency: "EUR", chosen: true });
  });

  it("cookie com moeda desconhecida cai na moeda do país", async () => {
    req.cookie = "XYZ";
    req.cfCountry = "JP";
    expect(await getRegion()).toEqual({ country: "JP", currency: "JPY", chosen: false });
  });

  it("o país da Cloudflare (request.cf) vale sobre o cabeçalho", async () => {
    req.cfCountry = "US";
    req.header = { "cf-ipcountry": "BR" };
    expect((await getRegion()).currency).toBe("USD");
  });

  it("em reais, não converte nem busca o câmbio", async () => {
    req.cfCountry = "BR";
    const money = await moneyFormatter();
    expect(money.converted).toBe(false);
    expect(money.fmt(14900)).not.toContain("≈");
    expect(getRates).not.toHaveBeenCalled();
  });
});
