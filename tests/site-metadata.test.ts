import { describe, expect, it } from "vitest";
import type { Creator } from "@/db/schema";
import {
  asSentence,
  creatorMetadata,
  DEFAULT_OG_IMAGE,
  LLMS_TXT_PATH,
  pageAlternates,
  schemaPrice,
  videoOffer,
} from "@/lib/site";

describe("pageAlternates", () => {
  it("leva a canônica e o link da versão em markdown", () => {
    expect(pageAlternates("/criador/novo")).toEqual({
      canonical: "/criador/novo",
      types: { "text/markdown": LLMS_TXT_PATH },
    });
    expect(LLMS_TXT_PATH).toBe("/llms.txt");
  });
});

describe("asSentence", () => {
  it("põe ponto final só quando falta", () => {
    expect(asSentence("Skincare sem enrolação")).toBe("Skincare sem enrolação.");
    expect(asSentence("Skincare sem enrolação!")).toBe("Skincare sem enrolação!");
    expect(asSentence("Testo tudo.")).toBe("Testo tudo.");
    expect(asSentence("Ele disse “oi.”")).toBe("Ele disse “oi.”");
  });

  it("junta espaços e devolve vazio para texto vazio", () => {
    expect(asSentence("  casa \n  e  decoração ")).toBe("casa e decoração.");
    expect(asSentence("   ")).toBe("");
  });
});

describe("schemaPrice", () => {
  it("escreve centavos com ponto decimal e duas casas", () => {
    expect(schemaPrice(4990)).toBe("49.90");
    expect(schemaPrice(15000)).toBe("150.00");
    expect(schemaPrice(1)).toBe("0.01");
  });
});

describe("videoOffer", () => {
  const c = { id: "lu-beleza", name: "Lu Beleza", priceCents: 12900 };

  it("descreve o vídeo como serviço com preço em reais", () => {
    const offer = videoOffer(c, true);
    expect(offer).toMatchObject({
      "@type": "Offer",
      price: "129.00",
      priceCurrency: "BRL",
      availability: "https://schema.org/InStock",
      itemOffered: { "@type": "Service", provider: { "@type": "Person", name: "Lu Beleza" } },
    });
    expect(String(offer.url)).toMatch(/\/avatares\/lu-beleza$/);
  });

  it("marca fora de estoque quando o avatar ainda não gera vídeos", () => {
    expect(videoOffer(c, false).availability).toBe("https://schema.org/OutOfStock");
  });
});

describe("creatorMetadata", () => {
  it("leva o link do /llms.txt junto da canônica", () => {
    const c = { id: "lu", name: "Lu Beleza", bio: "Beleza real.", imageUrl: "/avatars/lu.png" } as Creator;
    const meta = creatorMetadata(c, "/avatares/lu", "Lu Beleza (@lu)");
    expect(meta.alternates).toEqual(pageAlternates("/avatares/lu"));
  });
});

describe("DEFAULT_OG_IMAGE", () => {
  it("aponta para a imagem de prévia do site, no tamanho do Open Graph", () => {
    expect(DEFAULT_OG_IMAGE).toMatchObject({ url: "/opengraph-image.png", width: 1200, height: 630 });
    expect(DEFAULT_OG_IMAGE.alt.length).toBeGreaterThan(0);
  });
});
