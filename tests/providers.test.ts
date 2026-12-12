import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Os provedores do avatar (lib/providers.ts): preço, escolha do criador e prontidão, sem rede nem banco. */
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

import {
  availableProviders,
  creatorProviders,
  PROVIDERS,
  providerChoice,
  providerMinuteCents,
  providerMissing,
  providerReady,
} from "../src/lib/providers";
import { AVATAR_PROVIDERS } from "../src/db/schema";

/** Um avatar com tudo: rosto da Anam, foto do corpo, consentimento e licença. */
const full = {
  licenseActive: true,
  consentStatus: "accepted",
  anamAvatarId: "a1",
  anamVoiceId: "v1",
  bodyPhotoKey: "bodies/c1.jpg",
  liveAvatar: null,
  avatarProviders: ["anam", "omnihuman", "kling"],
} as const;
type C = Parameters<typeof availableProviders>[0];
const creator = (patch: Record<string, unknown> = {}) => ({ ...full, ...patch }) as unknown as C;

describe("minuto de plataforma por provedor", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("padrões (subsidiados): Anam R$ 0,99, OmniHuman R$ 15, Kling Pro R$ 5", () => {
    expect(providerMinuteCents("anam")).toBe(99);
    expect(providerMinuteCents("omnihuman")).toBe(1500);
    expect(providerMinuteCents("kling")).toBe(500);
  });

  it("cada um lê a sua variável; valores inválidos voltam ao padrão", () => {
    vi.stubEnv("PLATFORM_MINUTE_CENTS", "150");
    vi.stubEnv("FULL_BODY_MINUTE_CENTS", "4500");
    vi.stubEnv("KLING_MINUTE_CENTS", "1900");
    expect(providerMinuteCents("anam")).toBe(150);
    expect(providerMinuteCents("omnihuman")).toBe(4500);
    expect(providerMinuteCents("kling")).toBe(1900);
    vi.stubEnv("FULL_BODY_MINUTE_CENTS", "-1");
    vi.stubEnv("KLING_MINUTE_CENTS", "0");
    expect(providerMinuteCents("omnihuman")).toBe(1500);
    expect(providerMinuteCents("kling")).toBe(500);
  });

  it("o formato vem do provedor", () => {
    expect(PROVIDERS.anam.format).toBe("head");
    expect(PROVIDERS.omnihuman.format).toBe("full_body");
    expect(PROVIDERS.kling.format).toBe("full_body");
    expect(providerChoice("kling", "R$ 27,00")).toMatchObject({ id: "kling", fullBody: true, minutePrice: "R$ 27,00" });
  });
});

describe("os provedores do criador", () => {
  it("na ordem dele, sem repetir nem valor estranho; nunca vazio", () => {
    expect(creatorProviders({ avatarProviders: ["kling", "anam", "kling"] })).toEqual(["kling", "anam"]);
    expect(creatorProviders({ avatarProviders: ["x" as never, "omnihuman"] })).toEqual(["omnihuman"]);
    expect(creatorProviders({ avatarProviders: [] })).toEqual(["anam"]);
    expect(creatorProviders({ avatarProviders: null as never })).toEqual(["anam"]);
  });
});

describe("prontidão", () => {
  beforeEach(() => {
    vi.stubEnv("ANAM_API_KEY", "a");
    vi.stubEnv("FAL_KEY", "f");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("tudo pronto: os liberados, na ordem do criador", () => {
    expect(availableProviders(creator({ avatarProviders: ["kling", "anam"] }))).toEqual(["kling", "anam"]);
    for (const p of AVATAR_PROVIDERS) expect(providerMissing(creator(), p)).toBeNull();
  });

  it("sem a foto do corpo, só a Anam; e a tela diz o que falta", () => {
    const c = creator({ bodyPhotoKey: null });
    expect(availableProviders(c)).toEqual(["anam"]);
    expect(providerMissing(c, "kling")).toBe("Precisa da foto do corpo: grave de novo.");
  });

  it("sem a fal, nenhum corpo inteiro; sem a Anam, nenhum rosto e ombros", () => {
    vi.stubEnv("FAL_KEY", "");
    expect(providerReady(creator(), "omnihuman")).toBe(false);
    expect(providerMissing(creator(), "omnihuman")).toBe("Indisponível no momento.");
    expect(availableProviders(creator())).toEqual(["anam"]);
    vi.stubEnv("FAL_KEY", "f");
    vi.stubEnv("ANAM_API_KEY", "");
    expect(availableProviders(creator())).toEqual(["omnihuman", "kling"]);
  });

  it("sem o rosto da Anam, o corpo inteiro ainda grava", () => {
    const c = creator({ anamAvatarId: null });
    expect(providerReady(c, "anam")).toBe(false);
    expect(providerMissing(c, "anam")).toBe("Falta o rosto realista: grave de novo.");
    expect(providerReady(c, "kling")).toBe(true);
  });

  it("licença pausada: nenhum provedor", () => {
    const c = creator({ licenseActive: false });
    expect(availableProviders(c)).toEqual([]);
    expect(providerMissing(c, "anam")).toBe("A licença está pausada.");
  });

  it("avatar masculino sem voz masculina na fal: só a Anam", () => {
    const c = creator({ liveAvatar: { gender: "M" } });
    expect(availableProviders(c)).toEqual(["anam"]);
    expect(providerMissing(c, "omnihuman")).toMatch(/clone a sua/);
  });

  it("o que falta é null exatamente quando está pronto", () => {
    const cases = [creator(), creator({ bodyPhotoKey: null }), creator({ anamVoiceId: null }), creator({ consentStatus: "pending" })];
    for (const c of cases) {
      for (const p of AVATAR_PROVIDERS) expect(providerMissing(c, p) === null).toBe(providerReady(c, p));
    }
  });
});
