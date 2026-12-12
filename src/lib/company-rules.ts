/**
 * Regras puras da área da empresa: validação dos formulários (empresa e
 * produto), foto enviada, filtros da lista de pedidos e o total do mês. CNPJ,
 * contato e as etapas do cadastro moram em company-format.ts (servem também no
 * navegador) e saem daqui também. Sem banco e sem cookies: dá para testar sem o
 * Workers (tests/company.test.ts) e usar tanto nas actions quanto nas páginas.
 */

import { MARKETPLACES, type Marketplace, type OrderStatus } from "@/db/schema";
import {
  companyFieldErrors,
  companyName,
  normalizeCnpj,
  normalizeEmail,
  normalizePhone,
  parseHttpsUrl,
  type Get,
} from "./company-format";
import { parseBRLToCents } from "./money";

// O que não depende do banco mora em company-format.ts (serve também no navegador).
export {
  formatCnpj,
  formatPhone,
  formText,
  isValidCnpj,
  MARKETPLACE_CHOICES,
  normalizeCnpj,
  normalizeEmail,
  normalizePhone,
  parseHttpsUrl,
} from "./company-format";

/** Estado dos formulários da área da empresa: erro geral, ok e erros por campo. */
export type CompanyFormState = {
  error?: string;
  ok?: string;
  /** Erro de cada campo, pelo `name` do input. */
  fields?: Record<string, string>;
} | null;

/** Teto do preço de um produto (R$ 100.000,00), o mesmo do pedido (app/actions.ts). */
export const MAX_PRODUCT_PRICE_CENTS = 100_000_00;
/** Produtos ativos (não arquivados) por empresa. */
export const MAX_ACTIVE_PRODUCTS = 200;
/** O roteiro da IA precisa de uma frase de verdade sobre o produto. */
export const MIN_DETAILS = 20;
export const MAX_DETAILS = 3000;

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
export const PRODUCT_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export const isMarketplace = (v: unknown): v is Marketplace =>
  typeof v === "string" && (MARKETPLACES as readonly string[]).includes(v);

// ---------- formulários ----------

export interface CompanyInput {
  name: string;
  document: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  defaultMarketplace: Marketplace | null;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; fields: Record<string, string> };

/** Os dados da empresa (criar e editar). Só o nome é obrigatório. */
export function parseCompanyInput(get: Get): Parsed<CompanyInput> {
  const fields = companyFieldErrors(get);
  const mk = get("defaultMarketplace");
  if (mk && !isMarketplace(mk)) fields.defaultMarketplace = "Escolha uma das lojas da lista.";
  if (Object.keys(fields).length) return { ok: false, fields };
  const doc = get("document");
  return {
    ok: true,
    value: {
      name: companyName(get),
      document: doc ? normalizeCnpj(doc) : null,
      contactEmail: get("contactEmail") ? normalizeEmail(get("contactEmail")) : null,
      contactPhone: get("contactPhone") ? normalizePhone(get("contactPhone")) : null,
      defaultMarketplace: isMarketplace(mk) ? mk : null,
    },
  };
}

export interface ProductInput {
  name: string;
  details: string;
  priceCents: number | null;
  url: string | null;
  marketplace: Marketplace;
}

/** Um produto do catálogo. Preço em reais vira centavos; o link é só https. */
export function parseProductInput(get: Get): Parsed<ProductInput> {
  const fields: Record<string, string> = {};
  const name = get("name").replace(/\s+/g, " ");
  if (name.length < 2) fields.name = "Qual é o produto?";
  else if (name.length > 120) fields.name = "Use até 120 caracteres.";

  const details = get("details");
  if (details.length < MIN_DETAILS) {
    fields.details = `Conte um pouco mais (pelo menos ${MIN_DETAILS} caracteres): o roteiro do avatar sai daqui.`;
  } else if (details.length > MAX_DETAILS) {
    fields.details = `Use até ${MAX_DETAILS} caracteres.`;
  }

  const priceText = get("price");
  const cents = priceText ? parseBRLToCents(priceText) : null;
  if (priceText && (!cents || cents > MAX_PRODUCT_PRICE_CENTS)) fields.price = "Preço inválido, ex.: 49,90.";

  const url = parseHttpsUrl(get("url"));
  if (url === "invalid") fields.url = "O link precisa começar com https://";

  const mk = get("marketplace");
  if (!isMarketplace(mk)) fields.marketplace = "Escolha onde o produto é vendido.";

  if (Object.keys(fields).length || url === "invalid" || !isMarketplace(mk)) return { ok: false, fields };
  return { ok: true, value: { name, details, priceCents: cents, url, marketplace: mk } };
}

/** Centavos -> texto do campo de preço ("49,90"); vazio sem preço. */
export function centsToField(cents: number | null): string {
  return cents ? (cents / 100).toFixed(2).replace(".", ",") : "";
}

// ---------- imagens enviadas ----------

// A conferência da foto mora em image-file.ts (também serve aos pedidos e à live).
export { checkImage, pickedFile } from "./image-file";

// ---------- pedidos ----------

/** Abas da lista de pedidos: grupos de status, na ordem da tela. */
export const ORDER_TABS = {
  todos: { label: "Todos", statuses: null },
  andamento: { label: "Em andamento", statuses: ["awaiting_creator", "generating"] },
  pagamento: { label: "Esperando pagamento", statuses: ["awaiting_payment"] },
  prontos: { label: "Prontos", statuses: ["ready"] },
  problemas: { label: "Com problema", statuses: ["failed", "blocked", "rejected"] },
  cancelados: { label: "Cancelados", statuses: ["cancelled"] },
} as const satisfies Record<string, { label: string; statuses: readonly OrderStatus[] | null }>;
export type OrderTab = keyof typeof ORDER_TABS;

export const ORDER_SORTS = { recentes: "Mais recentes", antigos: "Mais antigos", valor: "Maior valor" } as const;
export type OrderSort = keyof typeof ORDER_SORTS;

export const ORDERS_PER_PAGE = 20;

export interface OrderQuery {
  tab: OrderTab;
  q: string;
  sort: OrderSort;
  page: number;
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Lê os filtros da URL (?status=&busca=&ordem=&pagina=); valor estranho vira o padrão. */
export function parseOrderQuery(params: Record<string, string | string[] | undefined>): OrderQuery {
  const tab = one(params.status);
  const sort = one(params.ordem);
  const page = Number.parseInt(one(params.pagina), 10);
  return {
    tab: tab in ORDER_TABS ? (tab as OrderTab) : "todos",
    q: one(params.busca).trim().slice(0, 80),
    sort: sort in ORDER_SORTS ? (sort as OrderSort) : "recentes",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
  };
}

/** A URL da lista com estes filtros (os padrões ficam de fora). */
export function orderQueryHref(q: OrderQuery, change: Partial<OrderQuery> = {}): string {
  const next = { ...q, page: 1, ...change };
  const sp = new URLSearchParams();
  if (next.tab !== "todos") sp.set("status", next.tab);
  if (next.q) sp.set("busca", next.q);
  if (next.sort !== "recentes") sp.set("ordem", next.sort);
  if (next.page > 1) sp.set("pagina", String(next.page));
  const s = sp.toString();
  return s ? `/empresa/pedidos?${s}` : "/empresa/pedidos";
}

/** O mínimo de um pedido que a lista filtra e ordena. */
export interface ListedOrder {
  status: OrderStatus;
  productName: string;
  creatorName: string;
  amountCents: number;
  createdAt: string;
}

/** Sem acento e em minúsculas, para a busca achar "serum" em "Sérum". */
export function fold(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

/** Quantos pedidos em cada aba (a busca vale para as contagens também). */
export function countByTab(list: readonly ListedOrder[]): Record<OrderTab, number> {
  const out = Object.fromEntries(Object.keys(ORDER_TABS).map((k) => [k, 0])) as Record<OrderTab, number>;
  for (const o of list) {
    out.todos++;
    for (const [k, t] of Object.entries(ORDER_TABS)) {
      if (t.statuses && (t.statuses as readonly OrderStatus[]).includes(o.status)) out[k as OrderTab]++;
    }
  }
  return out;
}

/** Busca (produto ou avatar), aba, ordem e página. Devolve a página e as contagens. */
export function filterOrders<T extends ListedOrder>(
  list: readonly T[],
  q: OrderQuery,
): { items: T[]; counts: Record<OrderTab, number>; total: number; pages: number; page: number } {
  const needle = fold(q.q);
  const searched = needle
    ? list.filter((o) => fold(o.productName).includes(needle) || fold(o.creatorName).includes(needle))
    : [...list];
  const counts = countByTab(searched);
  const statuses = ORDER_TABS[q.tab].statuses as readonly OrderStatus[] | null;
  const inTab = statuses ? searched.filter((o) => statuses.includes(o.status)) : searched;
  inTab.sort((a, b) =>
    q.sort === "valor"
      ? b.amountCents - a.amountCents || b.createdAt.localeCompare(a.createdAt)
      : q.sort === "antigos"
        ? a.createdAt.localeCompare(b.createdAt)
        : b.createdAt.localeCompare(a.createdAt),
  );
  const pages = Math.max(1, Math.ceil(inTab.length / ORDERS_PER_PAGE));
  const page = Math.min(q.page, pages);
  return {
    items: inTab.slice((page - 1) * ORDERS_PER_PAGE, page * ORDERS_PER_PAGE),
    counts,
    total: inTab.length,
    pages,
    page,
  };
}

// ---------- datas e resumo ----------

const TIME_ZONE = "America/Sao_Paulo";

/** Data do banco ("2026-12-01 13:00:00", UTC sem fuso, ou ISO) como Date. */
export function parseDbDate(v: string): Date {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(v) ? v : `${v.replace(" ", "T")}Z`);
}

/** "2026-12" no fuso do Brasil. */
export function monthKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit" }).format(d);
}

/** "11/12/2026" no fuso do Brasil. */
export function formatDay(v: string): string {
  return parseDbDate(v).toLocaleDateString("pt-BR", { timeZone: TIME_ZONE });
}

/** Total gasto no mês corrente (fuso do Brasil): a soma dos pedidos pagos neste mês, em centavos. */
export function monthlySpentCents(
  list: readonly { amountCents: number; paidAt: string | null }[],
  now: Date = new Date(),
): number {
  const month = monthKey(now);
  return list.reduce((sum, o) => (o.paidAt && monthKey(parseDbDate(o.paidAt)) === month ? sum + o.amountCents : sum), 0);
}

/** Os números do painel. */
export function companySummary(
  list: readonly { status: OrderStatus; amountCents: number; paidAt: string | null }[],
  now: Date = new Date(),
) {
  const count = (s: readonly OrderStatus[]) => list.filter((o) => s.includes(o.status)).length;
  return {
    inProgress: count(ORDER_TABS.andamento.statuses),
    awaitingPayment: count(ORDER_TABS.pagamento.statuses),
    ready: count(ORDER_TABS.prontos.statuses),
    spentThisMonthCents: monthlySpentCents(list, now),
  };
}
