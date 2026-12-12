/**
 * Os pedidos de um avatar na área do criador: as abas de /criador/pedidos, o
 * ganho do mês e os links que levam o `?id=` do avatar de página em página.
 * Só cálculo, sem banco nem React.
 */

import type { Order, OrderStatus } from "@/db/schema";

export type CreatorTab = "aprovar" | "andamento" | "prontos" | "recusados";

type TabOrder = Pick<Order, "status" | "selfUse">;

export const CREATOR_TABS: { id: CreatorTab; label: string; empty: string }[] = [
  { id: "aprovar", label: "Para aprovar", empty: "Nada esperando você. Quando uma loja pagar um pedido, ele aparece aqui." },
  { id: "andamento", label: "Em andamento", empty: "Nenhum pedido esperando o Pix ou a gravação." },
  { id: "prontos", label: "Prontos", empty: "Nenhum vídeo pronto nem live liberada ainda." },
  { id: "recusados", label: "Recusados", empty: "Nenhum pedido recusado, barrado ou cancelado." },
];

const CLOSED: readonly OrderStatus[] = ["rejected", "blocked", "cancelled"];

/** O pedido espera o criador aprovar (o uso próprio não passa por aprovação). */
export const needsApproval = (o: TabOrder) => o.status === "awaiting_creator" && !o.selfUse;

export function orderTab(o: TabOrder): CreatorTab {
  if (needsApproval(o)) return "aprovar";
  if (o.status === "ready") return "prontos";
  if (CLOSED.includes(o.status)) return "recusados";
  // Esperando o Pix, a gravação, uma nova tentativa ou (no uso próprio) a saída do vídeo.
  return "andamento";
}

/** A aba da URL (?aba=), ou "aprovar" se vier outra coisa. */
export function parseTab(v: unknown): CreatorTab {
  const s = Array.isArray(v) ? v[0] : v;
  return CREATOR_TABS.some((t) => t.id === s) ? (s as CreatorTab) : "aprovar";
}

export function countTabs(list: readonly TabOrder[]): Record<CreatorTab, number> {
  const counts: Record<CreatorTab, number> = { aprovar: 0, andamento: 0, prontos: 0, recusados: 0 };
  for (const o of list) counts[orderTab(o)]++;
  return counts;
}

/** Data gravada pelo D1 ("YYYY-MM-DD HH:MM:SS", em UTC) ou ISO. */
export function parseStoredDate(s: string): Date {
  return new Date(s.includes("T") ? s : `${s.replace(" ", "T")}Z`);
}

/** "2026-12" no fuso do Brasil. */
export function monthKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(d);
}

/**
 * Ganho do criador no mês de `now`: os pedidos prontos de lojas (sem o uso
 * próprio), pela data da aprovação (ou do pagamento). `share` é o ganho de um
 * pedido (lib/market.ts, earnedShareCents: numa live, só os minutos usados).
 */
export function monthEarningsCents<O extends Pick<Order, "status" | "selfUse" | "approvedAt" | "paidAt" | "createdAt">>(
  list: readonly O[],
  share: (o: O) => number,
  now: Date = new Date(),
): number {
  const month = monthKey(now);
  return list
    .filter((o) => o.status === "ready" && !o.selfUse)
    .filter((o) => monthKey(parseStoredDate(o.approvedAt ?? o.paidAt ?? o.createdAt)) === month)
    .reduce((sum, o) => sum + share(o), 0);
}

/** Link de uma página da área para um avatar: o `?id=` segue de página em página. */
export function creatorHref(path: string, id: string, extra: Record<string, string> = {}): string {
  return `${path}?${new URLSearchParams({ id, ...extra }).toString()}`;
}

/** Dia curto no fuso do Brasil. */
export function formatDay(s: string): string {
  return parseStoredDate(s).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "short" });
}
