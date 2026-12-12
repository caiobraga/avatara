/**
 * Retratos em mais de um tamanho. O retrato guardado no R2 tem 768 px de largura,
 * mas a vitrine o mostra com 130 a 300 px: o navegador escolhe pelo srcset uma
 * versão menor, que a rota /api/retrato gera uma vez e guarda no R2.
 *
 * Sem import de servidor: os componentes de cliente (Coverflow, ProductTabs) também usam.
 */

/** Larguras geradas, além do original. */
/** 720: o retrato grande da página do avatar no celular (343 a 380 px na tela, DPR 1,75 a 2). */
export const PORTRAIT_WIDTHS = [320, 480, 720] as const;
export type PortraitWidth = (typeof PORTRAIT_WIDTHS)[number];

/** Largura do retrato que copyAvatarMedia guarda (o da Anam). */
const ORIGINAL_WIDTH = 768;

/** Retrato nosso no R2: avatars/<nome>.jpg, direto na pasta (as versões ficam em subpastas). */
const STORED_PORTRAIT = /^\/avatars\/[^/]+\.jpg$/;

/** Rota que devolve o retrato na largura pedida. */
export function portraitUrl(src: string, width: PortraitWidth): string {
  return `/api/retrato?w=${width}&src=${encodeURIComponent(src)}`;
}

/**
 * srcset do retrato, ou undefined para imagens que não são retratos do R2
 * (o retrato genérico local, por exemplo): ficam só com o src.
 */
export function portraitSrcSet(src: string): string | undefined {
  let path: string;
  try {
    path = new URL(src).pathname;
  } catch {
    return undefined;
  }
  if (!STORED_PORTRAIT.test(path)) return undefined;
  return [...PORTRAIT_WIDTHS.map((w) => `${portraitUrl(src, w)} ${w}w`), `${src} ${ORIGINAL_WIDTH}w`].join(", ");
}

/** Chave no R2 da versão menor: avatars/w480/<nome>.webp. Null se a chave não for de retrato. */
export function portraitVariantKey(key: string, width: PortraitWidth): string | null {
  if (!STORED_PORTRAIT.test(`/${key}`)) return null;
  return `avatars/w${width}/${key.slice("avatars/".length, -".jpg".length)}.webp`;
}

/** Diz se a largura pedida é uma das geradas. */
export function isPortraitWidth(n: number): n is PortraitWidth {
  return (PORTRAIT_WIDTHS as readonly number[]).includes(n);
}
