import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

const { liveVoiceAfter, hasLiveClone } = await import("../src/lib/voice");
const { creatorVoice, fullBodyReady } = await import("../src/lib/full-body");

describe("voz do criador", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("um rosto novo troca a voz padrão, mas mantém o clone em uso", () => {
    expect(liveVoiceAfter({ anamVoiceId: "padrao-velha", anamStockVoiceId: null }, "padrao-nova")).toEqual({
      anamVoiceId: "padrao-nova",
      anamStockVoiceId: null,
    });
    expect(liveVoiceAfter({ anamVoiceId: "clone", anamStockVoiceId: "padrao-velha" }, "padrao-nova")).toEqual({
      anamVoiceId: "clone",
      anamStockVoiceId: "padrao-nova",
    });
    expect(hasLiveClone({ anamStockVoiceId: "x" })).toBe(true);
  });

  it("os vídeos usam o clone; sem ele, a voz padrão do gênero", () => {
    expect(creatorVoice({ liveAvatar: null, falVoiceId: "meu-clone" })).toBe("meu-clone");
    expect(creatorVoice({ liveAvatar: null, falVoiceId: null })).toBe("Wise_Woman");
    expect(creatorVoice({ liveAvatar: { gender: "M" } as never, falVoiceId: null })).toBeNull();
  });

  it("voz masculina com clone libera o corpo inteiro", () => {
    vi.stubEnv("FAL_KEY", "k");
    const base = { bodyPhotoKey: "bodies/c.jpg", consentStatus: "accepted" as const, licenseActive: true, liveAvatar: { gender: "M" } as never };
    expect(fullBodyReady({ ...base, falVoiceId: null })).toBe(false);
    expect(fullBodyReady({ ...base, falVoiceId: "meu-clone" })).toBe(true);
  });
});
