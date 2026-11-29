import { describe, expect, it } from "vitest";
import { todayISO } from "../src/lib/dates";

describe("datas", () => {
  it("usa o fuso de São Paulo para 'hoje'", () => {
    // 02:00 UTC de 1º/12 ainda é 30/11 em São Paulo (UTC-3)
    expect(todayISO(new Date("2026-12-01T02:00:00Z"))).toBe("2026-11-30");
  });
  it("ainda é o mesmo dia até 23:59 em São Paulo", () => {
    expect(todayISO(new Date("2026-11-30T02:59:59Z"))).toBe("2026-11-29");
    expect(todayISO(new Date("2026-11-30T03:00:00Z"))).toBe("2026-11-30");
  });
});
