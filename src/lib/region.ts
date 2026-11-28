import { getCloudflareContext } from "@opennextjs/cloudflare";
import { cookies, headers } from "next/headers";
import { CURRENCIES, CURRENCY_LOCALE, currencyForCountry, FALLBACK_RATES, formatMoney, getRates, type Currency } from "./currency";

/**
 * Região de quem visita. A Cloudflare informa o país (request.cf.country);
 * a pessoa pode trocar a moeda à mão (cookie). Sem nada disso, Brasil.
 */

export const CURRENCY_COOKIE = "avatara_moeda";

export interface Region {
  country: string | null;
  currency: Currency;
  /** true quando a pessoa escolheu a moeda à mão */
  chosen: boolean;
}

export async function getRegion(): Promise<Region> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  // No Workers, request.cf.country sempre vem; o cabeçalho é reserva.
  let cfCountry: string | undefined;
  try {
    cfCountry = getCloudflareContext().cf?.country as string | undefined;
  } catch {
    // fora do Workers
  }
  const country = cfCountry ?? h.get("cf-ipcountry") ?? null;
  const chosen = jar.get(CURRENCY_COOKIE)?.value as Currency | undefined;
  if (chosen && CURRENCIES.includes(chosen)) return { country, currency: chosen, chosen: true };
  return { country, currency: currencyForCountry(country), chosen: false };
}

/** Formatador de preços para esta requisição: centavos de real -> moeda local. */
export async function moneyFormatter(): Promise<{
  currency: Currency;
  /** Preço na moeda local (aproximado se não for real). */
  fmt: (brlCents: number) => string;
  /** Preço em reais, a moeda da cobrança. */
  brl: (brlCents: number) => string;
  converted: boolean;
  ratesSource: string;
}> {
  const [{ currency }, rates] = await Promise.all([getRegion(), getRates()]);
  const converted = currency !== "BRL";
  return {
    currency,
    converted,
    ratesSource: rates.source,
    fmt: (c) => (converted ? `≈ ${formatMoney(c, currency, rates.rates)}` : formatMoney(c, "BRL", rates.rates)),
    brl: (c) => formatMoney(c, "BRL", rates.rates),
  };
}

/**
 * Converte um valor em outra moeda (ex.: yuan, dólar) para a moeda do
 * visitante, pelo câmbio do dia. Usado nos números de mercado da home.
 */
export async function localAmount(
  amount: number,
  from: Currency,
): Promise<{ value: number; currency: Currency; locale: string }> {
  const [{ currency }, rates] = await Promise.all([getRegion(), getRates()]);
  const r = rates.rates;
  const fromRate = from === "BRL" ? 1 : r[from] ?? FALLBACK_RATES[from] ?? 1;
  const toRate = currency === "BRL" ? 1 : r[currency] ?? FALLBACK_RATES[currency] ?? 1;
  return { value: (amount / fromRate) * toRate, currency, locale: CURRENCY_LOCALE[currency] };
}
