/** Dinheiro é sempre centavos inteiros. Aqui só formatamos e lemos texto. */

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

export function formatBRL(cents: number): string {
  return brl.format(cents / 100);
}

/**
 * Lê um valor digitado ("150", "150,50", "R$ 1.234,56", "1234.5")
 * e devolve centavos. Devolve null se não for um valor válido.
 */
export function parseBRLToCents(input: string): number | null {
  const cleaned = input.replace(/R\$|\s/g, "").trim();
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  let normalized: string;
  if (cleaned.includes(",")) {
    // Formato brasileiro: ponto é milhar, vírgula é decimal.
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    // "1.234" sem vírgula: ponto de milhar.
    normalized = cleaned.replace(/\./g, "");
  } else {
    normalized = cleaned;
  }
  const [reais, centavos = ""] = normalized.split(".");
  const cents = Number(reais) * 100 + Number(centavos.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Divide um preço entre taxa da plataforma e parte do criador, em centavos inteiros. */
export function splitAmount(priceCents: number, feeBps: number) {
  const platformFeeCents = Math.round((priceCents * feeBps) / 10_000);
  return { platformFeeCents, creatorShareCents: priceCents - platformFeeCents };
}
