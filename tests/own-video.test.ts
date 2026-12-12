import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

const { clonedVoiceId, ownVideoExt, ownVideoPrefix, ownVideoReady } = await import("../src/lib/own-video");
const { availableProviders, creatorProviders, PROVIDERS, providerMinuteCents } = await import("../src/lib/providers");

describe("vídeo próprio", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("loja nenhuma pede o vídeo próprio, nem com o valor forjado na lista do criador", () => {
    expect(creatorProviders({ avatarProviders: ["sync", "kling"] as never })).toEqual(["kling"]);
    expect(creatorProviders({ avatarProviders: ["sync"] as never })).toEqual(["anam"]);
    const ready = {
      avatarProviders: ["sync"] as never,
      licenseActive: true,
      consentStatus: "accepted" as const,
      anamAvatarId: null,
      anamVoiceId: null,
      bodyPhotoKey: null,
      liveAvatar: null,
    };
    vi.stubEnv("FAL_KEY", "k");
    expect(availableProviders(ready)).not.toContain("sync");
  });

  it("precisa da fal, da licença e do consentimento", () => {
    vi.stubEnv("FAL_KEY", "k");
    expect(ownVideoReady({ consentStatus: "accepted", licenseActive: true })).toBe(true);
    expect(ownVideoReady({ consentStatus: "accepted", licenseActive: false })).toBe(false);
    expect(ownVideoReady({ consentStatus: "pending", licenseActive: true })).toBe(false);
    vi.stubEnv("FAL_KEY", "");
    expect(ownVideoReady({ consentStatus: "accepted", licenseActive: true })).toBe(false);
  });

  it("o formato e o preço do minuto do provedor sync", () => {
    expect(PROVIDERS.sync.format).toBe("own_video");
    expect(PROVIDERS.sync.live).toBe(false);
    expect(providerMinuteCents("sync")).toBe(2990);
    vi.stubEnv("OWN_VIDEO_MINUTE_CENTS", "3500");
    expect(providerMinuteCents("sync")).toBe(3500);
  });

  it("lê a voz clonada e monta as chaves do criador", () => {
    expect(clonedVoiceId({ custom_voice_id: "voz_1" })).toBe("voz_1");
    expect(clonedVoiceId({})).toBeNull();
    expect(clonedVoiceId(null)).toBeNull();
    expect(ownVideoPrefix("abc")).toBe("own-videos/abc-");
    expect(ownVideoExt("video/quicktime")).toBe("mov");
    expect(ownVideoExt("video/webm")).toBe("webm");
    expect(ownVideoExt("video/mp4")).toBe("mp4");
  });
});
