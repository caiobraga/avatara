import { getCloudflareContext } from "@opennextjs/cloudflare";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { CURRENCIES, CURRENCY_LOCALE, currencyForCountry, FALLBACK_RATES, formatMoney, getRates, isCurrency, type Currency, type RatesCache } from "./currency";
import { formatBRL } from "./money";

/**
 * Região de quem visita. A Cloudflare informa o país (request.cf.country);
 * a pessoa pode trocar a moeda à mão (cookie). Sem nada disso, Brasil.
 * getRegion, moneyFormatter e o câmbio usam o cache() do React: rodam uma vez
 * por requisição, por mais que o layout e as páginas chamem.
 */

export const CURRENCY_COOKIE = "avatara_moeda";

/** Câmbio desta requisição: uma busca só, por mais valores que a página converta. */
const ratesForRequest = cache(getRates);

/** Quanto uma página espera o câmbio externo antes de usar a tabela de reserva. */
const RATES_BUDGET_MS = 600;

/**
 * Câmbio com prazo, para o HTML não esperar a API externa num isolate frio (até 2 x 2,5 s).
 * Passado o prazo, a tabela de reserva; a busca segue em segundo plano e enche o cache
 * para as próximas visitas.
 */
const ratesWithinBudget = cache(async (): Promise<RatesCache> => {
  const pending = ratesForRequest();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), RATES_BUDGET_MS);
  });
  const fx = await Promise.race([pending, late]);
  clearTimeout(timer);
  if (fx) return fx;
  try {
    getCloudflareContext().ctx.waitUntil(pending);
  } catch {
    // fora do Workers: a busca segue sozinha
  }
  return { rates: FALLBACK_RATES, at: Date.now(), expiresAt: 0, source: "tabela de reserva", name: null, fallback: [...CURRENCIES].filter((c) => c !== "BRL") };
});

export interface Region {
  country: string | null;
  currency: Currency;
  /** true quando a pessoa escolheu a moeda à mão */
  chosen: boolean;
}

export const getRegion = cache(async (): Promise<Region> => {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  // No Workers, request.cf.country sempre vem; o cabeçalho é reserva.
  let cfCountry: string | undefined;
  try {
    cfCountry = getCloudflareContext().cf?.country as string | undefined;
  } catch {
    // fora do Workers
  }
  const country = cfCountry ?? h.get("cf-ipcountry") ?? null;
  const chosen = jar.get(CURRENCY_COOKIE)?.value;
  if (isCurrency(chosen)) return { country, currency: chosen, chosen: true };
  return { country, currency: currencyForCountry(country), chosen: false };
});

export interface MoneyFormatter {
  currency: Currency;
  /** Preço na moeda local (aproximado se não for real). */
  fmt: (brlCents: number) => string;
  /** Preço em reais, a moeda da cobrança. */
  brl: (brlCents: number) => string;
  converted: boolean;
  /** De onde veio o câmbio da moeda do visitante; vazio quando converted é false. */
  ratesLabel: string;
}

/** Formatador de preços para esta requisição: centavos de real -> moeda local. */
export const moneyFormatter = cache(async (): Promise<MoneyFormatter> => {
  const { currency } = await getRegion();
  if (currency === "BRL") {
    // Quem vê em reais (o caso padrão) não espera o câmbio externo.
    return { currency, converted: false, ratesLabel: "", fmt: formatBRL, brl: formatBRL };
  }
  const fx = await ratesWithinBudget();
  return {
    currency,
    converted: true,
    ratesLabel: fx.name && !fx.fallback.includes(currency) ? `câmbio do dia, ${fx.name}` : "câmbio aproximado",
    fmt: (c) => `≈ ${formatMoney(c, currency, fx.rates)}`,
    brl: formatBRL,
  };
});

/**
 * Converte um valor em outra moeda (ex.: yuan, dólar) para a moeda do
 * visitante, pelo câmbio do dia. Usado nos números de mercado da home.
 */
export async function localAmount(
  amount: number,
  from: Currency,
): Promise<{ value: number; currency: Currency; locale: string }> {
  const [{ currency }, { rates }] = await Promise.all([getRegion(), ratesWithinBudget()]);
  return { value: (amount / rates[from]) * rates[currency], currency, locale: CURRENCY_LOCALE[currency] };
}
