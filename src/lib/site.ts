/**
 * O endereço público do site, num lugar só: a base das URLs absolutas do
 * Open Graph, do canonical, do sitemap, do robots, do llms.txt e do JSON-LD.
 * Só cálculo, sem banco.
 */

/** O endereço do deploy na Cloudflare (README, "No ar"). */
export const PUBLIC_URL = "https://avatara.caiotagb.workers.dev";

export const SITE_NAME = "Avatara";

/** Base das URLs absolutas: APP_URL do ambiente, ou o endereço público. Um APP_URL inválido não derruba o site. */
export function siteUrl(): URL {
  try {
    return new URL(process.env.APP_URL || PUBLIC_URL);
  } catch {
    return new URL(PUBLIC_URL);
  }
}

/**
 * URL absoluta de um caminho do site ("/avatares/x" → "https://…/avatares/x").
 * A home sai sem a barra final ("https://…"), igual ao canonical que o Next escreve,
 * para o canonical, o JSON-LD, o sitemap e o llms.txt darem o mesmo endereço.
 */
export function absoluteUrl(path: string): string {
  const url = new URL(path, siteUrl());
  return url.pathname === "/" && !url.search && !url.hash ? url.origin : url.toString();
}
