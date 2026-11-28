import { describe, expect, it } from "vitest";
import { daysBetween, isValidISODate, todayISO } from "../src/lib/dates";

describe("datas", () => {
  it("usa o fuso de São Paulo para 'hoje'", () => {
    // 02:00 UTC de 1º/12 ainda é 30/11 em São Paulo (UTC-3)
    expect(todayISO(new Date("2026-12-01T02:00:00Z"))).toBe("2026-11-30");
  });
  it("valida datas reais", () => {
    expect(isValidISODate("2026-02-28")).toBe(true);
    expect(isValidISODate("2026-02-30")).toBe(false);
    expect(isValidISODate("10/12/2026")).toBe(false);
  });
  it("conta dias", () => {
    expect(daysBetween("2026-11-28", "2026-12-10")).toBe(12);
    expect(daysBetween("2026-11-28", "2026-11-25")).toBe(-3);
  });
});
