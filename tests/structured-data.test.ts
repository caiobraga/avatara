import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { siteFaqs } from "../src/lib/geo";
import { PLACEHOLDER_PORTRAIT } from "../src/lib/looks";
import { formatBRL } from "../src/lib/money";
import { PUBLIC_URL } from "../src/lib/site";
import {
  CREATOR_AVATAR_NOTE,
  creatorProfileJsonLd,
  DEMO_PERSONA_NOTE,
  faqJsonLd,
  organizationJsonLd,
  serializeJsonLd,
  websiteJsonLd,
  withSentence,
  type CreatorProfileFields,
} from "../src/lib/structured-data";

/** JSON-LD (lib/structured-data.ts): o que buscadores e IAs leem de cada página. */

const ENV_KEYS = ["APP_URL", "PLATFORM_MINUTE_CENTS"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};
beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

const lu: CreatorProfileFields = {
  name: "Lu Beleza",
  handle: "@lubeleza",
  bio: "Skincare sem frescura e maquiagem que dura o dia todo.",
  imageUrl: "https://lab.anam.ai/persona_thumbnails/liv.png",
  niches: ["beleza", "moda"],
  demo: true,
  licenseMinuteCents: 500,
};

type Obj = Record<string, unknown>;
const person = (ld: Obj) => ld.mainEntity as Obj;

describe("serializeJsonLd", () => {
  it("uma bio com </script> e U+2028 não fecha a tag nem quebra a linha", () => {
    const bio = 'Oi</script><script>alert("x")</script> & <b>\u2028fim\u2029';
    const out = serializeJsonLd({ bio });
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(out).not.toContain("</script");
    expect(out).toContain("\\u003c/script\\u003e");
    expect(out).toContain("\\u0026");
    expect(out).toContain("\\u2028");
    expect(out).toContain("\\u2029");
    // Continua JSON válido, com o texto original.
    expect(JSON.parse(out)).toEqual({ bio });
  });
});

describe("organização e site", () => {
  it("o site aponta para a organização pelo @id, com URLs absolutas do endereço público", () => {
    const org = organizationJsonLd();
    const site = websiteJsonLd();
    expect(org["@type"]).toBe("Organization");
    expect(org["@id"]).toBe(`${PUBLIC_URL}/#organization`);
    expect(org.url).toBe(`${PUBLIC_URL}/`);
    expect(org.logo).toBe(`${PUBLIC_URL}/icon.svg`);
    // Nada inventado: sem redes sociais nem endereço.
    expect(org).not.toHaveProperty("sameAs");
    expect(org).not.toHaveProperty("address");
    expect(site["@type"]).toBe("WebSite");
    expect(site["@id"]).toBe(`${PUBLIC_URL}/#website`);
    expect(site.inLanguage).toBe("pt-BR");
    expect(site.publisher).toEqual({ "@id": org["@id"] });
    // O site não tem busca.
    expect(site).not.toHaveProperty("potentialAction");
  });

  it("segue o APP_URL do ambiente", () => {
    process.env.APP_URL = "https://exemplo.test";
    expect(organizationJsonLd()["@id"]).toBe("https://exemplo.test/#organization");
    expect(websiteJsonLd().url).toBe("https://exemplo.test/");
  });
});

describe("faqJsonLd", () => {
  it("tem as mesmas perguntas e respostas de siteFaqs(), palavra por palavra", () => {
    process.env.PLATFORM_MINUTE_CENTS = "149";
    const faqs = siteFaqs();
    const ld = faqJsonLd(faqs);
    expect(ld["@type"]).toBe("FAQPage");
    const entities = ld.mainEntity as { "@type": string; name: string; acceptedAnswer: { "@type": string; text: string } }[];
    expect(entities).toHaveLength(faqs.length);
    entities.forEach((q, i) => {
      expect(q["@type"]).toBe("Question");
      expect(q.name).toBe(faqs[i].question);
      expect(q.acceptedAnswer["@type"]).toBe("Answer");
      expect(q.acceptedAnswer.text).toBe(faqs[i].answer);
    });
    // O preço do ambiente chega na resposta.
    expect(entities.some((q) => q.acceptedAnswer.text.includes(formatBRL(149)))).toBe(true);
  });
});

describe("creatorProfileJsonLd", () => {
  it("avatar de demonstração: ProfilePage com a Person e o aviso de persona fictícia", () => {
    const ld = creatorProfileJsonLd(lu, "/avatares/demo-lubeleza");
    expect(ld["@type"]).toBe("ProfilePage");
    expect(ld.url).toBe(`${PUBLIC_URL}/avatares/demo-lubeleza`);
    expect(ld.isPartOf).toEqual({ "@id": `${PUBLIC_URL}/#website` });
    const p = person(ld);
    expect(p["@type"]).toBe("Person");
    expect(p.name).toBe("Lu Beleza");
    expect(p.alternateName).toBe("@lubeleza");
    expect(p.description).toBe(lu.bio);
    expect(p.knowsAbout).toEqual(["beleza", "moda"]);
    expect(p.disambiguatingDescription).toBe(DEMO_PERSONA_NOTE);
    expect(String(p.disambiguatingDescription)).toMatch(/fictícia/);
    expect(String(p.disambiguatingDescription)).toMatch(/não uma pessoa real/);
  });

  it("avatar de criador real: diz que o avatar é de IA e licenciado pelo próprio criador", () => {
    const p = person(creatorProfileJsonLd({ ...lu, demo: false }, "/avatares/x"));
    expect(p.disambiguatingDescription).toBe(CREATOR_AVATAR_NOTE);
    expect(String(p.disambiguatingDescription)).toMatch(/Avatar de IA licenciado pelo próprio criador/);
  });

  it("a foto sai absoluta, venha ela relativa ou completa; o retrato neutro fica de fora", () => {
    expect(person(creatorProfileJsonLd({ ...lu, imageUrl: "/avatars/lu.png" }, "/avatares/x")).image).toBe(
      `${PUBLIC_URL}/avatars/lu.png`,
    );
    expect(person(creatorProfileJsonLd(lu, "/avatares/x")).image).toBe(lu.imageUrl);
    expect(person(creatorProfileJsonLd({ ...lu, imageUrl: PLACEHOLDER_PORTRAIT }, "/avatares/x"))).not.toHaveProperty(
      "image",
    );
  });

  it("sem nichos, sem knowsAbout", () => {
    expect(person(creatorProfileJsonLd({ ...lu, niches: [] }, "/avatares/x"))).not.toHaveProperty("knowsAbout");
  });

  it("a oferta é só a licença por minuto, em reais, e avisa do minuto de plataforma à parte", () => {
    process.env.PLATFORM_MINUTE_CENTS = "99";
    const offer = person(creatorProfileJsonLd({ ...lu, licenseMinuteCents: 1490 }, "/avatares/x")).makesOffer as Obj;
    expect(offer["@type"]).toBe("Offer");
    expect(offer.name).toBe("Licença de imagem do avatar, por minuto de vídeo");
    expect(offer.price).toBe(14.9);
    expect(offer.priceCurrency).toBe("BRL");
    expect(offer.priceSpecification).toEqual({
      "@type": "UnitPriceSpecification",
      price: 14.9,
      priceCurrency: "BRL",
      unitText: "minuto",
    });
    expect(String(offer.description)).toContain("minuto de plataforma");
    expect(String(offer.description)).toContain(formatBRL(99));
    expect(String(offer.description)).toContain("cobrado à parte");
  });

  it("usa o minuto de plataforma que a página mostra (criador sem a Anam: corpo inteiro)", () => {
    const offer = person(creatorProfileJsonLd(lu, "/avatares/x", 500)).makesOffer as Obj;
    expect(String(offer.description)).toContain(`a partir de ${formatBRL(500)}`);
  });

  it("uma bio maliciosa sai escapada no script", () => {
    const out = serializeJsonLd(creatorProfileJsonLd({ ...lu, bio: "</script><script>alert(1)</script>\u2028" }, "/avatares/x"));
    expect(out).not.toMatch(/[<>\u2028]/);
    expect(person(JSON.parse(out)).description).toBe("</script><script>alert(1)</script>\u2028");
  });
});

describe("withSentence", () => {
  it("junta a bio e a frase com um ponto só", () => {
    expect(withSentence("Skincare sem frescura.", "Avatar de IA.")).toBe("Skincare sem frescura. Avatar de IA.");
    expect(withSentence("Skincare sem frescura", "Avatar de IA.")).toBe("Skincare sem frescura. Avatar de IA.");
    expect(withSentence("  ", "Avatar de IA.")).toBe("Avatar de IA.");
  });
});
