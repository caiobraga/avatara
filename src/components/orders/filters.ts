/**
 * "Meus pedidos": as abas por status, a busca e a data relativa. Só cálculo,
 * sem banco nem React: o servidor filtra e manda a lista pronta.
 */

import type { OrderStatus } from "@/db/schema";

export type OrderFilterId = "todos" | "voce" | "andamento" | "prontos" | "encerrados";

export interface OrderFilter {
  id: OrderFilterId;
  label: string;
  /** null: todos os status. */
  statuses: readonly OrderStatus[] | null;
  /** O que dizer quando a aba está vazia. */
  empty: string;
}

export const ORDER_FILTERS: readonly OrderFilter[] = [
  { id: "todos", label: "Todos", statuses: null, empty: "Nenhum pedido neste navegador." },
  {
    id: "voce",
    label: "Precisa de você",
    statuses: ["awaiting_payment", "failed"],
    empty: "Nada esperando por você: nenhum Pix a pagar nem vídeo a tentar de novo.",
  },
  {
    id: "andamento",
    label: "Em andamento",
    statuses: ["awaiting_creator", "generating"],
    empty: "Nenhum pedido esperando o criador ou a gravação.",
  },
  { id: "prontos", label: "Prontos", statuses: ["ready"], empty: "Nenhum vídeo ou live pronto ainda." },
  {
    id: "encerrados",
    label: "Encerrados",
    statuses: ["blocked", "rejected", "cancelled"],
    empty: "Nenhum pedido barrado, recusado ou cancelado.",
  },
];

/** A aba da URL (?filtro=), ou "todos" se vier outra coisa. */
export function parseFilter(v: unknown): OrderFilterId {
  return ORDER_FILTERS.some((f) => f.id === v) ? (v as OrderFilterId) : "todos";
}

export function filterById(id: OrderFilterId): OrderFilter {
  return ORDER_FILTERS.find((f) => f.id === id) ?? ORDER_FILTERS[0];
}

export function matchesFilter(status: OrderStatus, id: OrderFilterId): boolean {
  const statuses = filterById(id).statuses;
  return statuses === null || statuses.includes(status);
}

/** Minúsculas e sem acento: "Sérum" acha "serum". */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim();

/** A busca (?q=, até 80 letras), já limpa; "" sem busca. */
export function parseQuery(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, 80) : "";
}

/** O pedido bate com a busca? Procura no produto e no nome do avatar. */
export function matchesSearch(o: { productName: string; creator: { name: string } }, q: string): boolean {
  const needle = fold(q);
  if (!needle) return true;
  return fold(o.productName).includes(needle) || fold(o.creator.name).includes(needle);
}

/** Quantos pedidos em cada aba (a busca já aplicada). */
export function countByFilter(list: readonly { status: OrderStatus }[]): Record<OrderFilterId, number> {
  const counts = Object.fromEntries(ORDER_FILTERS.map((f) => [f.id, 0])) as Record<OrderFilterId, number>;
  for (const o of list) {
    for (const f of ORDER_FILTERS) if (matchesFilter(o.status, f.id)) counts[f.id]++;
  }
  return counts;
}

/** A data do banco (CURRENT_TIMESTAMP, "YYYY-MM-DD HH:MM:SS" em UTC) ou ISO. */
export function parseDbDate(s: string): Date {
  return new Date(/[TZ]/.test(s) ? s : `${s.replace(" ", "T")}Z`);
}

const DAY_MONTH = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "short", timeZone: "America/Sao_Paulo" });
const DAY_MONTH_YEAR = new Intl.DateTimeFormat("pt-BR", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "America/Sao_Paulo",
});

/** "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias", "2 de dez." */
export function relativeDate(created: string, now: Date = new Date()): string {
  const date = parseDbDate(created);
  const diff = now.getTime() - date.getTime();
  if (Number.isNaN(diff)) return "";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "ontem";
  if (days < 7) return `há ${days} dias`;
  return (date.getFullYear() === now.getFullYear() ? DAY_MONTH : DAY_MONTH_YEAR).format(date);
}

/** O "Pedir de novo": o formulário do avatar começa com os dados deste pedido. */
export function reorderHref(o: { id: string; creatorId: string }): string {
  return `/avatares/${o.creatorId}?pedido=${o.id}`;
}
