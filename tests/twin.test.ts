import { describe, expect, it } from "vitest";
import { consentLinkExpired, twinFailureMessage, twinPhase } from "../src/lib/twin-state";
import { SELF_USE_PRICE_CENTS, selfUsePrice } from "../src/lib/self-use";

const state = (lookStatus: string, consentStatus: string | null) => ({ lookStatus, consentStatus, error: null });

describe("twinPhase (gêmeo digital da HeyGen)", () => {
  it("pede a confirmação antes de tudo, mesmo durante o treino", () => {
    expect(twinPhase(state("processing", null))).toBe("consent");
    expect(twinPhase(state("processing", "pending"))).toBe("consent");
    expect(twinPhase(state("completed", "pending"))).toBe("consent");
  });

  it("com a confirmação aceita, espera o treino e depois fica pronto", () => {
    expect(twinPhase(state("processing", "accepted"))).toBe("training");
    expect(twinPhase(state("completed", "accepted"))).toBe("ready");
  });

  it("falha no treino ou confirmação recusada", () => {
    expect(twinPhase(state("failed", "accepted"))).toBe("failed");
    expect(twinPhase(state("completed", "rejected"))).toBe("failed");
    expect(twinFailureMessage(state("completed", "rejected"))).toContain("confirmação");
    expect(twinFailureMessage(state("failed", null))).toContain("treinar");
  });

  it("o link da HeyGen vence", () => {
    const now = Date.parse("2026-11-28T12:00:00Z");
    expect(consentLinkExpired(null, now)).toBe(true);
    expect(consentLinkExpired("2026-11-28T11:59:59Z", now)).toBe(true);
    expect(consentLinkExpired("2026-11-29T11:00:00Z", now)).toBe(false);
  });
});

describe("selfUsePrice (plano reduzido do criador)", () => {
  it("cobra o preço reduzido, nunca acima do preço do próprio criador", () => {
    expect(selfUsePrice(15_000)).toBe(SELF_USE_PRICE_CENTS);
    expect(selfUsePrice(1_000)).toBe(1_000);
  });
});
