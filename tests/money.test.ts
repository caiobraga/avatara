import { describe, expect, it } from "vitest";
import { formatBRL, parseBRLToCents } from "../src/lib/money";

describe("parseBRLToCents", () => {
  it.each([
    ["150", 15000],
    ["150,5", 15050],
    ["150,50", 15050],
    ["R$ 1.234,56", 123456],
    ["1.234", 123400],
    ["1234.5", 123450],
    ["0,99", 99],
  ])("lê %s como %i centavos", (input, cents) => {
    expect(parseBRLToCents(input)).toBe(cents);
  });

  it.each(["", "abc", "1,2,3", "-10", "0", "12,345"])("recusa %s", (input) => {
    expect(parseBRLToCents(input)).toBeNull();
  });
});

describe("formatBRL", () => {
  it("formata centavos como reais", () => {
    expect(formatBRL(123456).replace(/\s/g, " ")).toBe("R$ 1.234,56");
  });
});
