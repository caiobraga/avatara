/**
 * Plano reduzido: o próprio criador pede vídeos do avatar dele. Paga só o custo
 * da plataforma, sem repasse para ele mesmo e sem passo de aprovação.
 */

/** Preço do vídeo para o próprio criador (nunca acima do preço que ele cobra). */
export const SELF_USE_PRICE_CENTS = 1990;

export function selfUsePrice(creatorPriceCents: number): number {
  return Math.min(SELF_USE_PRICE_CENTS, creatorPriceCents);
}
