import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A cena acima de 5 MiB, que o OmniHuman recusa (file_too_large), lida pelo tamanho no R2. */
const sizes = new Map<string, number>();
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => ({
    env: { MEDIA: { head: async (key: string) => (sizes.has(key) ? { size: sizes.get(key) } : null) } },
  }),
}));

import { sceneTooBig, VIDEO_IMAGE_MAX_BYTES } from "../src/lib/full-body";

describe("tamanho da cena", () => {
  beforeEach(() => vi.stubEnv("MEDIA_PUBLIC_URL", "https://media.example"));
  afterEach(() => {
    vi.unstubAllEnvs();
    sizes.clear();
  });

  it("a cena PNG de 5,5 MB passa do teto; a JPEG de 1,5 MB, não", async () => {
    sizes.set("scenes/a.png", 5_512_788);
    sizes.set("scenes/b.jpg", 1_500_000);
    expect(VIDEO_IMAGE_MAX_BYTES).toBe(5_242_880);
    expect(await sceneTooBig("https://media.example/scenes/a.png")).toBe(true);
    expect(await sceneTooBig("https://media.example/scenes/b.jpg")).toBe(false);
  });

  it("sem cena, cena de fora ou arquivo que sumiu: não bloqueia", async () => {
    expect(await sceneTooBig(null)).toBe(false);
    expect(await sceneTooBig("https://outro.example/scenes/a.png")).toBe(false);
    expect(await sceneTooBig("https://media.example/scenes/sumiu.png")).toBe(false);
  });
});
