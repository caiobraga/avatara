import { describe, expect, it } from "vitest";
import { isPortraitWidth, portraitSrcSet, portraitUrl, portraitVariantKey } from "@/lib/portrait";

const R2 = "https://pub-x.r2.dev/avatars/lubeleza-123.jpg";

describe("portraitSrcSet", () => {
  it("lista as versões menores pela rota e o original com 768w", () => {
    expect(portraitSrcSet(R2)).toBe(
      `${portraitUrl(R2, 320)} 320w, ${portraitUrl(R2, 480)} 480w, ${portraitUrl(R2, 720)} 720w, ${R2} 768w`,
    );
    expect(portraitUrl(R2, 480)).toBe(`/api/retrato?w=480&src=${encodeURIComponent(R2)}`);
  });

  it("deixa sem srcset o que não é retrato do R2", () => {
    expect(portraitSrcSet("/retrato-generico.png")).toBeUndefined();
    expect(portraitSrcSet("https://pub-x.r2.dev/avatars/lubeleza-123-idle.mp4")).toBeUndefined();
    expect(portraitSrcSet("https://pub-x.r2.dev/avatars/w480/lubeleza-123.webp")).toBeUndefined();
    expect(portraitSrcSet("https://pub-x.r2.dev/videos/abc.jpg")).toBeUndefined();
  });
});

describe("portraitVariantKey", () => {
  it("põe a versão numa subpasta por largura, em WebP", () => {
    expect(portraitVariantKey("avatars/lubeleza-123.jpg", 320)).toBe("avatars/w320/lubeleza-123.webp");
    expect(portraitVariantKey("avatars/caio.gbraga3-9.jpg", 480)).toBe("avatars/w480/caio.gbraga3-9.webp");
  });

  it("não tem versão para vídeo, outra pasta ou a própria versão", () => {
    expect(portraitVariantKey("avatars/lubeleza-123-idle.mp4", 320)).toBeNull();
    expect(portraitVariantKey("consent/abc.jpg", 320)).toBeNull();
    expect(portraitVariantKey("avatars/w480/lubeleza-123.webp", 480)).toBeNull();
  });
});

describe("isPortraitWidth", () => {
  it("aceita só as larguras geradas", () => {
    expect(isPortraitWidth(320)).toBe(true);
    expect(isPortraitWidth(480)).toBe(true);
    expect(isPortraitWidth(768)).toBe(false);
    expect(isPortraitWidth(Number.NaN)).toBe(false);
  });
});
