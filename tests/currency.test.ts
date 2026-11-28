import { describe, expect, it } from "vitest";
import { currencyForCountry, FALLBACK_RATES, formatMoney, minorDigits } from "../src/lib/currency";

const nbsp = (s: string) => s.replace(/ | /g, " ");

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
    expect(nbsp(formatMoney(10000, "USD", { BRL: 1, USD: 0.2 }))).toBe("$20.00");
  });
  it("euro no formato europeu", () => {
    expect(nbsp(formatMoney(10000, "EUR", { BRL: 1, EUR: 0.165 }))).toBe("16,50 €");
  });
  it("iene e peso chileno não têm centavos", () => {
    expect(minorDigits("JPY")).toBe(0);
    expect(minorDigits("CLP")).toBe(0);
    expect(nbsp(formatMoney(14900, "JPY", { BRL: 1, JPY: 28.46 }))).toBe("￥4,241");
  });
});
