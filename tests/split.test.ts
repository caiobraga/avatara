import { describe, expect, it } from "vitest";
import { splitAmount } from "../src/lib/money";

describe("splitAmount", () => {
  it("separa 20% para a plataforma e o resto para o criador", () => {
    expect(splitAmount(14900, 2000)).toEqual({ platformFeeCents: 2980, creatorShareCents: 11920 });
  });
  it("a soma das partes é sempre o preço, mesmo com arredondamento", () => {
    for (const price of [1001, 1999, 12345, 99999]) {
      const { platformFeeCents, creatorShareCents } = splitAmount(price, 1750);
      expect(platformFeeCents + creatorShareCents).toBe(price);
      expect(Number.isInteger(platformFeeCents)).toBe(true);
    }
  });
});
