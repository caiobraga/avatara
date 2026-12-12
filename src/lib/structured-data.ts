/**
 * Dados estruturados (JSON-LD, schema.org) para buscadores e IAs generativas:
 * a organização, o site, as perguntas frequentes e o perfil de cada avatar.
 * Só cálculo, sem banco e sem React: components/JsonLd.tsx põe na página.
 * Nada de fato inventado: sem redes sociais, endereço ou busca, que não temos.
 */
import type { Creator } from "@/db/schema";
import type { Faq } from "./geo";
import { SITE_SUMMARY } from "./geo";
import { PLACEHOLDER_PORTRAIT } from "./looks";
import { formatBRL } from "./money";
import { platformMinuteCents } from "./pricing";
import { absoluteUrl, SITE_NAME } from "./site";

type JsonLdObject = Record<string, unknown>;

const CONTEXT = "https://schema.org";

/** Ids estáveis: o site e as páginas apontam para a organização por eles. */
export const organizationId = () => absoluteUrl("/#organization");
export const websiteId = () => absoluteUrl("/#website");

export function organizationJsonLd(): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "Organization",
    "@id": organizationId(),
    name: SITE_NAME,
    url: absoluteUrl("/"),
    logo: absoluteUrl("/icon.svg"),
    description: SITE_SUMMARY,
  };
}

export function websiteJsonLd(): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "WebSite",
    "@id": websiteId(),
    name: SITE_NAME,
    url: absoluteUrl("/"),
    inLanguage: "pt-BR",
    description: SITE_SUMMARY,
    publisher: { "@id": organizationId() },
  };
}

/** As mesmas perguntas e respostas que a home mostra na tela. */
export function faqJsonLd(faqs: Faq[]): JsonLdObject {
  return {
    "@context": CONTEXT,
    "@type": "FAQPage",
    inLanguage: "pt-BR",
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };
}

/** Os campos do criador que o perfil público usa. */
export type CreatorProfileFields = Pick<
  Creator,
  "name" | "handle" | "bio" | "imageUrl" | "niches" | "demo" | "licenseMinuteCents"
>;

/** URL absoluta da foto (relativa ou completa); null para o retrato neutro ou uma URL inválida. */
export function profileImageUrl(imageUrl: string): string | null {
  if (!imageUrl || imageUrl === PLACEHOLDER_PORTRAIT) return null;
  try {
    return absoluteUrl(imageUrl);
  } catch {
    return null;
  }
}

/** Avatar de demonstração: persona fictícia, não uma pessoa real. */
export const DEMO_PERSONA_NOTE =
  "Persona fictícia de demonstração, não uma pessoa real: avatar de IA com rosto e voz de banco licenciados pela Anam.";
/** Avatar de criador: o próprio criador licencia o avatar. */
export const CREATOR_AVATAR_NOTE = `Avatar de IA licenciado pelo próprio criador no ${SITE_NAME}. O conteúdo do avatar é gerado por IA e identificado como #publi.`;

/** A bio seguida de uma frase nossa, com ponto entre as duas mesmo quando a bio não termina em um. */
export function withSentence(bio: string, sentence: string): string {
  const text = bio.trim();
  if (!text) return sentence;
  return /[.!?…]$/.test(text) ? `${text} ${sentence}` : `${text}. ${sentence}`;
}

/**
 * O perfil público de um avatar (/avatares/[id]): ProfilePage com a Person, e a
 * oferta da licença de imagem por minuto. A oferta é só a licença, que o criador
 * define; o minuto de plataforma é cobrado à parte, e a descrição diz isso.
 */
export function creatorProfileJsonLd(
  creator: CreatorProfileFields,
  path: string,
  /** O minuto de plataforma que a página mostra (o do provedor mais barato do criador). */
  platformMinute: number = platformMinuteCents(),
): JsonLdObject {
  const url = absoluteUrl(path);
  const image = profileImageUrl(creator.imageUrl);
  const price = creator.licenseMinuteCents / 100;
  const person: JsonLdObject = {
    "@type": "Person",
    "@id": `${url}#avatar`,
    name: creator.name,
    alternateName: creator.handle,
    description: creator.bio,
    disambiguatingDescription: creator.demo ? DEMO_PERSONA_NOTE : CREATOR_AVATAR_NOTE,
    url,
    ...(image && { image }),
    ...(creator.niches.length > 0 && { knowsAbout: creator.niches }),
    makesOffer: {
      "@type": "Offer",
      name: "Licença de imagem do avatar, por minuto de vídeo",
      description: `Preço da licença de imagem, definido pelo criador, por minuto de vídeo gravado ou ao vivo. Quem contrata paga também o minuto de plataforma do Avatara (a partir de ${formatBRL(platformMinute)}), cobrado à parte.`,
      url,
      price,
      priceCurrency: "BRL",
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price,
        priceCurrency: "BRL",
        unitText: "minuto",
      },
    },
  };
  return {
    "@context": CONTEXT,
    "@type": "ProfilePage",
    "@id": url,
    url,
    name: `${creator.name} (${creator.handle})`,
    inLanguage: "pt-BR",
    isPartOf: { "@id": websiteId() },
    mainEntity: person,
  };
}

const UNSAFE = /[<>&\u2028\u2029]/g;

/**
 * JSON.stringify seguro dentro de <script>: troca <, >, &, U+2028 e U+2029 pelo
 * escape \uXXXX. A bio é texto do criador: um "</script>" nela não fecha a tag.
 */
export function serializeJsonLd(data: object): string {
  return JSON.stringify(data).replace(UNSAFE, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
