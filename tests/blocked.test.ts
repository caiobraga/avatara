import { describe, expect, it } from "vitest";
import { MAX_BLOCKED, normalizeBlocked } from "../src/lib/blocked";

describe("normalizeBlocked (Não divulgo)", () => {
  it("limpa espaços e tira vazias", () => {
    expect(normalizeBlocked(["  suplementos ", "", "bebidas   alcoólicas"])).toEqual([
      "suplementos",
      "bebidas alcoólicas",
    ]);
  });

  it("tira repetidas sem diferenciar maiúsculas", () => {
    expect(normalizeBlocked(["Eletrônicos", "eletrônicos", "ELETRÔNICOS"])).toEqual(["Eletrônicos"]);
  });

  it("guarda no máximo 10, cada uma com até 40 letras", () => {
    const many = Array.from({ length: 15 }, (_, i) => `categoria ${i}`);
    expect(normalizeBlocked(many)).toHaveLength(MAX_BLOCKED);
    expect(normalizeBlocked(["x".repeat(60)])[0]).toHaveLength(40);
  });
});
