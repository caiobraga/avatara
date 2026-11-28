/**
 * Dinheiro regionalizado. O valor de verdade é sempre em centavos de real (BRL),
 * que é a moeda em que cobramos (Pix). Para quem visita de outro país, mostramos
 * o valor aproximado na moeda local, pelo câmbio do dia.
 */

export type Currency =
  | "BRL"
  | "USD"
  | "EUR"
  | "GBP"
  | "MXN"
  | "ARS"
  | "COP"
  | "CLP"
  | "PEN"
  | "UYU"
  | "CAD"
  | "JPY"
  | "CNY";

export const CURRENCIES: Currency[] = [
  "BRL",
  "USD",
  "EUR",
  "GBP",
  "MXN",
  "ARS",
  "COP",
  "CLP",
  "PEN",
  "UYU",
  "CAD",
  "JPY",
  "CNY",
];

/** Locale usado para formatar cada moeda do jeito local. */
export const CURRENCY_LOCALE: Record<Currency, string> = {
  BRL: "pt-BR",
  USD: "en-US",
  EUR: "de-DE",
  GBP: "en-GB",
  MXN: "es-MX",
  ARS: "es-AR",
  COP: "es-CO",
  CLP: "es-CL",
  PEN: "es-PE",
  UYU: "es-UY",
  CAD: "en-CA",
  JPY: "ja-JP",
  CNY: "zh-CN",
};

const EURO_COUNTRIES = [
  "AT", "BE", "CY", "DE", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT",
  "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK",
];

/** País (ISO 3166-1 alfa-2) -> moeda. O que não estiver aqui vê em dólar. */
export function currencyForCountry(country: string | null | undefined): Currency {
  const c = (country ?? "").toUpperCase();
  if (c === "BR" || c === "") return "BRL";
  if (EURO_COUNTRIES.includes(c)) return "EUR";
  const map: Record<string, Currency> = {
    US: "USD", GB: "GBP", MX: "MXN", AR: "ARS", CO: "COP", CL: "CLP",
    PE: "PEN", UY: "UYU", CA: "CAD", JP: "JPY", CN: "CNY",
  };
  // "XX" (desconhecido) e "T1" (Tor) na Cloudflare caem no dólar.
  return map[c] ?? "USD";
}

/** Quantos reais valem 1 unidade de cada moeda é o inverso disto: 1 BRL = rate unidades. */
export type Rates = Partial<Record<Currency, number>> & { BRL: 1 };

/**
 * Câmbio de reserva (1 BRL em cada moeda, ExchangeRate-API, 28/11/2026), usado só se as
 * fontes on-line falharem. Marcado como aproximado na tela.
 */
export const FALLBACK_RATES: Rates = {
  BRL: 1,
  USD: 0.179,
  EUR: 0.163,
  GBP: 0.1361,
  MXN: 3.509,
  ARS: 286.7,
  COP: 614.9,
  CLP: 182.9,
  PEN: 0.6222,
  UYU: 6.989,
  CAD: 0.2542,
  JPY: 28.46,
  CNY: 1.177,
};

/** Casas decimais oficiais de cada moeda (JPY e CLP não têm centavos). */
export function minorDigits(currency: Currency): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
    .maximumFractionDigits ?? 2;
}

/**
 * Converte centavos de real para a moeda alvo e formata no padrão local.
 * Valores convertidos são arredondados para um preço "redondo" de vitrine
 * (sem frações de centavo), e marcados como aproximados por quem chama.
 */
export function formatMoney(brlCents: number, currency: Currency, rates: Rates): string {
  const rate = currency === "BRL" ? 1 : rates[currency] ?? FALLBACK_RATES[currency] ?? 1;
  const value = (brlCents / 100) * rate;
  const digits = minorDigits(currency);
  const factor = 10 ** digits;
  const rounded = Math.round(value * factor) / factor;
  return new Intl.NumberFormat(CURRENCY_LOCALE[currency], {
    style: "currency",
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(rounded);
}

type RatesCache = { rates: Rates; at: number; source: string };
let cache: RatesCache | null = null;
const TTL_MS = 6 * 60 * 60 * 1000;

async function fetchJson(url: string, timeoutMs: number): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function pick(raw: Record<string, number>): Rates {
  const out: Rates = { BRL: 1 };
  for (const c of CURRENCIES) {
    const v = raw[c];
    if (c !== "BRL" && typeof v === "number" && Number.isFinite(v) && v > 0) out[c] = v;
  }
  return out;
}

/**
 * Câmbio do dia com base no real. Fonte principal: ExchangeRate-API (aberta,
 * sem chave). Reserva: Frankfurter (Banco Central Europeu). Último recurso:
 * tabela fixa. Guardado em memória por 6 horas.
 */
export async function getRates(): Promise<RatesCache> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  try {
    const d = (await fetchJson("https://open.er-api.com/v6/latest/BRL", 2500)) as {
      result?: string;
      rates?: Record<string, number>;
    };
    if (d.result === "success" && d.rates) {
      cache = { rates: pick(d.rates), at: Date.now(), source: "ExchangeRate-API" };
      return cache;
    }
  } catch {
    // tenta a próxima fonte
  }
  try {
    const d = (await fetchJson("https://api.frankfurter.dev/v1/latest?base=BRL", 2500)) as {
      rates?: Record<string, number>;
    };
    if (d.rates) {
      cache = { rates: { ...FALLBACK_RATES, ...pick(d.rates) }, at: Date.now(), source: "Frankfurter (BCE)" };
      return cache;
    }
  } catch {
    // usa a tabela fixa
  }
  return { rates: FALLBACK_RATES, at: Date.now(), source: "tabela de reserva" };
}
