import { describe, expect, it } from "vitest";
import { currencyForCountry, FALLBACK_RATES, formatMoney } from "../src/lib/currency";

const nbsp = (s: string) => s.replace(/[\u00A0\u202F]/g, " "); // o Intl usa espaço inseparável (U+00A0) e espaço fino (U+202F)

describe("moeda por país", () => {
  it.each([
    ["BR", "BRL"],
    ["US", "USD"],
    ["PT", "EUR"],
    ["DE", "EUR"],
    ["MX", "MXN"],
    ["AR", "ARS"],
    ["JP", "JPY"],
    ["XX", "USD"],
    ["", "BRL"],
    [null, "BRL"],
  ])("%s -> %s", (country, currency) => {
    expect(currencyForCountry(country)).toBe(currency);
  });
});

describe("formatMoney", () => {
  it("real sem conversão", () => {
    expect(nbsp(formatMoney(14900, "BRL", FALLBACK_RATES))).toBe("R$ 149,00");
  });
  it("converte para dólar no formato americano", () => {
    expect(nbsp(formatMoney(10000, "USD", { ...FALLBACK_RATES, USD: 0.2 }))).toBe("$20.00");
  });
  it("euro no formato europeu", () => {
    expect(nbsp(formatMoney(10000, "EUR", { ...FALLBACK_RATES, EUR: 0.165 }))).toBe("16,50 €");
  });
  it("iene e peso chileno não têm centavos", () => {
    // As casas decimais vêm do próprio Intl (ISO 4217): 0 no iene e no peso chileno.
    expect(nbsp(formatMoney(14900, "JPY", { ...FALLBACK_RATES, JPY: 28.46 }))).toBe("￥4,241");
    expect(nbsp(formatMoney(14900, "CLP", { ...FALLBACK_RATES, CLP: 170.5 }))).toBe("$25.405");
  });
});
