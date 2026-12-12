import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {}, ctx: { waitUntil() {} } }) }));

const { isLookBackground, isLookOutfit, lookAvailable, lookPrompt } = await import("../src/lib/look");

describe("visual do avatar", () => {
  it("o pedido muda só o que foi escolhido e sempre guarda o rosto", () => {
    const both = lookPrompt("estudio", "blazer");
    expect(both).toContain("blazer");
    expect(both).toContain("photo studio");
    expect(both).toContain("Keep the face, identity");
    const onlyOutfit = lookPrompt("manter", "camiseta");
    expect(onlyOutfit).toContain("t-shirt");
    expect(onlyOutfit).not.toContain("background to");
  });

  it("só aceita as opções da lista", () => {
    expect(isLookBackground("loja")).toBe(true);
    expect(isLookBackground("praia")).toBe(false);
    expect(isLookOutfit("polo")).toBe(true);
    expect(isLookOutfit("biquini")).toBe(false);
  });

  it("avatar de demonstração e sem consentimento não trocam o visual", () => {
    expect(lookAvailable({ demo: true, consentStatus: "accepted", anamAvatarId: "a" })).toMatch(/demonstração/);
    expect(lookAvailable({ demo: false, consentStatus: "pending", anamAvatarId: null })).toMatch(/consentimento/);
  });
});
