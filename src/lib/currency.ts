import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Dinheiro regionalizado. O valor de verdade é sempre em centavos de real (BRL),
 * que é a moeda em que cobramos (Pix). Para quem visita de outro país, mostramos
 * o valor aproximado na moeda local, pelo câmbio do dia.
 */

/** Moedas em que mostramos preços. A cobrança é sempre em BRL. */
export const CURRENCIES = [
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
] as const;

export type Currency = (typeof CURRENCIES)[number];

/** Confere um valor vindo de fora (cookie, formulário) antes de tratá-lo como moeda. */
export function isCurrency(v: unknown): v is Currency {
  return typeof v === "string" && (CURRENCIES as readonly string[]).includes(v);
}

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

/** Câmbio com base no real: 1 BRL = rates[moeda] unidades. Sempre completa. */
export type Rates = Record<Currency, number>;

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

/** Um formatador por moeda, criado na primeira vez e reaproveitado. */
const fmtCache = new Map<Currency, Intl.NumberFormat>();

function formatterFor(currency: Currency): Intl.NumberFormat {
  let f = fmtCache.get(currency);
  if (!f) {
    const digits =
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    f = new Intl.NumberFormat(CURRENCY_LOCALE[currency], {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    fmtCache.set(currency, f);
  }
  return f;
}

/**
 * Converte centavos de real para a moeda alvo e formata no padrão local.
 * Valores convertidos são arredondados para um preço "redondo" de vitrine
 * (sem frações de centavo), e marcados como aproximados por quem chama.
 */
export function formatMoney(brlCents: number, currency: Currency, rates: Rates): string {
  // O formatador já fixa as casas decimais da moeda e arredonda para elas.
  return formatterFor(currency).format((brlCents / 100) * rates[currency]);
}

/**
 * Câmbio guardado: `at` é quando foi buscado, `expiresAt` quando deixa de valer.
 * `name` é a fonte (null na tabela fixa) e `fallback` as moedas que vieram da reserva.
 */
export type RatesCache = {
  rates: Rates;
  at: number;
  expiresAt: number;
  source: string;
  name: string | null;
  fallback: Currency[];
};
let cache: RatesCache | null = null;
/**
 * Início da atualização em segundo plano (0 = nenhuma). Vence em 10 s, para nunca ficar
 * presa se o Workers cancelar a tarefa.
 */
let refreshAt = 0;
const REFRESH_TIMEOUT_MS = 10_000;
const TTL_MS = 6 * 60 * 60 * 1000;
/** Com as fontes fora do ar, a tabela de reserva vale por 10 min antes de tentar de novo. */
const RETRY_MS = 10 * 60 * 1000;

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

/**
 * Tabela completa a partir da resposta de uma fonte: o que faltar (ou vier inválido)
 * sai da reserva, e `missing` diz quais moedas foram essas.
 */
function pick(raw: Record<string, unknown>): { rates: Rates; missing: Currency[] } {
  const rates: Rates = { ...FALLBACK_RATES };
  const missing: Currency[] = [];
  for (const c of CURRENCIES) {
    if (c === "BRL") continue;
    const v = raw[c];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) rates[c] = v;
    else missing.push(c);
  }
  return { rates, missing };
}

/** Grava no cache o resultado de uma fonte, dizendo na origem o que veio da reserva. */
function store(name: string, raw: Record<string, unknown>): RatesCache {
  const { rates, missing } = pick(raw);
  const source = missing.length ? `${name} + tabela de reserva (${missing.join(", ")})` : name;
  const at = Date.now();
  cache = { rates, at, expiresAt: at + TTL_MS, source, name, fallback: missing };
  return cache;
}

/**
 * Câmbio do dia com base no real. Fonte principal: ExchangeRate-API (aberta,
 * sem chave). Reserva: Frankfurter (Banco Central Europeu). Último recurso:
 * tabela fixa. Guardado em memória por 6 horas (a tabela fixa, por 10 min).
 * Nenhuma promessa é dividida entre requisições: no Workers, uma requisição
 * cancelada deixaria a promessa pendente para sempre. Vencido o cache, responde
 * na hora com o que tem e atualiza em segundo plano (stale-while-revalidate).
 */
export async function getRates(): Promise<RatesCache> {
  const now = Date.now();
  if (cache && now < cache.expiresAt) return cache;
  if (cache) {
    // Vencido: responde já com o que tem e atualiza fora da requisição do visitante.
    if (now - refreshAt > REFRESH_TIMEOUT_MS) {
      refreshAt = now;
      const job = loadRates().finally(() => {
        refreshAt = 0;
      });
      try {
        getCloudflareContext().ctx.waitUntil(job);
      } catch {
        // fora do Workers: a busca segue sozinha
      }
    }
    return cache;
  }
  // Isolate frio: cada requisição espera a própria busca (até 2 x 2,5 s), sem promessa de outra.
  return loadRates();
}

async function loadRates(): Promise<RatesCache> {
  try {
    const d = (await fetchJson("https://open.er-api.com/v6/latest/BRL", 2500)) as {
      result?: string;
      rates?: Record<string, unknown>;
    };
    if (d.result === "success" && d.rates) return store("ExchangeRate-API", d.rates);
  } catch {
    // tenta a próxima fonte
  }
  try {
    // O BCE não publica ARS, COP, CLP, PEN nem UYU: essas vêm da reserva.
    const d = (await fetchJson("https://api.frankfurter.dev/v1/latest?base=BRL", 2500)) as {
      rates?: Record<string, unknown>;
    };
    if (d.rates) return store("Frankfurter (BCE)", d.rates);
  } catch {
    // usa a tabela fixa
  }
  const at = Date.now();
  // Com uma cotação real em cache (mesmo vencida), ela vale mais que a tabela fixa: só adia a nova tentativa.
  if (cache?.name) {
    cache = { ...cache, expiresAt: at + RETRY_MS };
    return cache;
  }
  // A reserva também fica em cache, mas vence em 10 min para tentar as fontes de novo.
  cache = {
    rates: FALLBACK_RATES,
    at,
    expiresAt: at + RETRY_MS,
    source: "tabela de reserva",
    name: null,
    fallback: [...CURRENCIES].filter((c) => c !== "BRL"),
  };
  return cache;
}
