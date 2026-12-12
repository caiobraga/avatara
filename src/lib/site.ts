import type { Metadata } from "next";
import type { Creator } from "@/db/schema";

/**
 * Dados do site para buscadores e prévias de link: endereço público, nome,
 * descrição e o Open Graph de cada página. Um só lugar para o layout, as
 * páginas, o robots.txt e o sitemap.xml não divergirem.
 */

export const SITE_NAME = "Avatara";

const PUBLIC_URL = "https://avatara.caiotagb.workers.dev";

export const SITE_DESCRIPTION =
  "Marketplace onde criadores licenciam o próprio avatar de IA. O avatar conversa ao vivo, apresenta produtos do TikTok Shop, da Shopee e do Mercado Livre, e o criador recebe por cada uso.";

/** Base das URLs absolutas (canônica, Open Graph, sitemap); um APP_URL inválido não derruba o site. */
export function siteUrl(): URL {
  try {
    return new URL(process.env.APP_URL || PUBLIC_URL);
  } catch {
    return new URL(PUBLIC_URL);
  }
}

/** URL absoluta de um caminho do site (ou de uma imagem já absoluta, que fica como está). */
export function absoluteUrl(path: string): string {
  return new URL(path, siteUrl()).toString();
}

/**
 * Open Graph de uma página. O `openGraph` de uma página substitui o do layout
 * inteiro (não mescla), então nome do site e idioma vão de novo aqui.
 */
export function pageOpenGraph(og: NonNullable<Metadata["openGraph"]>): Metadata["openGraph"] {
  return { siteName: SITE_NAME, locale: "pt_BR", type: "website", ...og };
}

/** Texto curto para a meta description: o Google corta perto de 160 caracteres. */
export function snippet(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(" ")) || cut}…`;
}

/** Perfil público de um criador: Open Graph de perfil, com o retrato dele como imagem de prévia. */
export function creatorMetadata(c: Creator, path: string, title: string): Metadata {
  const description = snippet(c.bio);
  const image = { url: absoluteUrl(c.imageUrl), alt: `Avatar de IA de ${c.name}` };
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: pageOpenGraph({ type: "profile", url: path, title, description, images: [image] }),
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

/** Escreve o JSON-LD sem deixar um `<` fechar o `<script>` (texto do criador entra aqui). */
export function jsonLdHtml(data: object): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
