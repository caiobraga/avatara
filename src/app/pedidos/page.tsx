import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  countByFilter,
  filterById,
  matchesFilter,
  matchesSearch,
  ORDER_FILTERS,
  parseFilter,
  parseQuery,
  relativeDate,
  reorderHref,
  type OrderFilterId,
} from "@/components/orders/filters";
import { buttonClass, ButtonLink, EmptyState as KitEmptyState, inputClass, linkClass, PageHeader, PageShell, Panel } from "@/components/kit";
import { StatusPill } from "@/components/ui";
import { currentCompanyId } from "@/lib/company";
import { isAccountCompany } from "@/lib/ids";
import { listOrders, type OrderView } from "@/lib/market";
import { orderProvider } from "@/lib/order-edit";
import { PROVIDERS } from "@/lib/providers";
import { moneyFormatter, type MoneyFormatter } from "@/lib/region";
import { myOrderIds } from "@/lib/visitor";

export const metadata: Metadata = { title: "Meus pedidos", robots: { index: false } };

export default function OrdersPage({ searchParams }: PageProps<"/pedidos">) {
  return (
    <PageShell>
      <PageHeader
        eyebrow="Pedidos"
        title="Meus pedidos"
        description="Os vídeos e as lives pedidos neste navegador, do Pix ao vídeo pronto."
        actions={
          <ButtonLink href="/#vitrine" variant="brand">
            Novo pedido
          </ButtonLink>
        }
      />
      <Suspense fallback={<ListSkeleton />}>
        <List searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-4" aria-hidden>
      <div className="h-11 w-full max-w-md animate-pulse rounded-full bg-black/5" />
      <div className="h-9 w-full max-w-xl animate-pulse rounded-full bg-black/5" />
      <div className="h-80 animate-pulse rounded-[28px] bg-black/5" />
    </div>
  );
}

/** Link de uma aba, guardando a busca. */
function hrefFor(filter: OrderFilterId, q: string): string {
  const params = new URLSearchParams();
  if (filter !== "todos") params.set("filtro", filter);
  if (q) params.set("q", q);
  const s = params.toString();
  return s ? `/pedidos?${s}` : "/pedidos";
}

async function List({ searchParams }: { searchParams: PageProps<"/pedidos">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const filter = parseFilter(sp.filtro);
  const q = parseQuery(sp.q);
  const ids = await myOrderIds();
  const [orders, money, companyId] = await Promise.all([listOrders({ ids }), moneyFormatter(), currentCompanyId()]);
  const all = orders.filter((o) => !o.companyId || o.companyId === companyId || !isAccountCompany(o.companyId));

  const companyLink = companyId ? (
    <Link href="/empresa/pedidos" className={`text-sm ${linkClass}`}>
      Ver todos os pedidos da empresa
    </Link>
  ) : null;

  if (all.length === 0) {
    return (
      <KitEmptyState
        title="Nenhum pedido neste navegador"
        description="Escolha um avatar na vitrine e peça um vídeo ou uma live. O pedido aparece aqui."
        action={
          <div className="flex flex-wrap items-center justify-center gap-4">
            <ButtonLink href="/#vitrine" variant="brand">
              Escolher um avatar
            </ButtonLink>
            {companyLink}
          </div>
        }
      />
    );
  }

  const searched = all.filter((o) => matchesSearch(o, q));
  const counts = countByFilter(searched);
  const list = searched.filter((o) => matchesFilter(o.status, filter));
  const now = new Date();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        {/* GET comum: a busca fica na URL (?q=), junto com a aba. */}
        <form action="/pedidos" role="search" className="flex w-full max-w-md gap-2">
          {filter !== "todos" && <input type="hidden" name="filtro" value={filter} />}
          <label className="sr-only" htmlFor="busca-pedidos">
            Buscar por produto ou avatar
          </label>
          <div className="relative min-w-0 flex-1">
            <svg
              aria-hidden
              viewBox="0 0 20 20"
              className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <circle cx="9" cy="9" r="5.5" />
              <path d="M13.5 13.5L17 17" />
            </svg>
            <input
              id="busca-pedidos"
              name="q"
              type="search"
              defaultValue={q}
              maxLength={80}
              placeholder="Buscar produto ou avatar"
              className={`${inputClass} rounded-full pl-10`}
            />
          </div>
          <button type="submit" className={buttonClass("primary", "md")}>
            Buscar
          </button>
        </form>
        {companyLink}
      </div>

      <nav aria-label="Filtrar pedidos" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {ORDER_FILTERS.map((f) => {
          const active = f.id === filter;
          return (
            <Link
              key={f.id}
              href={hrefFor(f.id, q)}
              aria-current={active ? "page" : undefined}
              className={`inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 ${
                active ? "bg-ink text-white" : "bg-white text-stone-600 ring-1 ring-black/10 hover:text-ink hover:ring-black/20"
              }`}
            >
              {f.label}
              <span
                className={`min-w-5 rounded-full px-1.5 text-center text-xs tabular-nums ${active ? "bg-white/15 text-white" : "bg-black/5 text-muted"}`}
              >
                {counts[f.id]}
              </span>
            </Link>
          );
        })}
      </nav>

      {list.length === 0 ? (
        <EmptyState filter={filter} q={q} />
      ) : (
        <Panel padding="none">
          <ul className="divide-y divide-black/5">
            {list.map((o) => (
              <OrderRow key={o.id} order={o} money={money} now={now} />
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function OrderRow({ order: o, money, now }: { order: OrderView; money: MoneyFormatter; now: Date }) {
  return (
    <li className="relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-4 transition first:rounded-t-[28px] last:rounded-b-[28px] hover:bg-white/70 sm:grid-cols-[auto_minmax(0,1fr)_auto_8.5rem] sm:px-6">
      {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
      <img src={o.creator.imageUrl} alt="" className="size-14 shrink-0 rounded-2xl object-cover ring-1 ring-black/5" />
      <div className="min-w-0 space-y-1">
        <Link
          href={`/pedidos/${o.id}`}
          className="block truncate font-semibold text-ink after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand-2"
        >
          {o.productName}
        </Link>
        <p className="truncate text-sm text-muted">
          {o.creator.name} · {o.kind === "live" ? "Live" : "Vídeo"} · {PROVIDERS[orderProvider(o)].label}
        </p>
      </div>
      <div className="flex flex-col items-end gap-1.5 text-right">
        <span className="hidden md:inline-flex">
          <StatusPill status={o.status} kind={o.kind} />
        </span>
        <span className="text-sm font-semibold text-ink tabular-nums">{money.fmt(o.amountCents)}</span>
        <time dateTime={o.createdAt} className="text-xs text-muted tabular-nums">
          {relativeDate(o.createdAt, now)}
        </time>
      </div>
      {/* No celular, o status ganha uma linha própria (o nome mais longo não cabe ao lado do preço). */}
      <div className="col-span-2 col-start-2 -mt-1 md:hidden">
        <StatusPill status={o.status} kind={o.kind} />
      </div>
      {/* Só vídeo: o formulário do avatar começa com os dados deste pedido. Acima do link da linha (z-10).
          A coluna fica reservada também na live, para os preços se alinharem entre as linhas. */}
      {o.kind === "video" ? (
        <div className="relative z-10 col-span-2 col-start-2 flex sm:col-span-1 sm:col-start-4 sm:row-start-1 sm:justify-end">
          <Link href={reorderHref(o)} className={buttonClass("secondary", "sm")}>
            Pedir de novo
          </Link>
        </div>
      ) : (
        <span aria-hidden className="hidden sm:col-start-4 sm:row-start-1 sm:block" />
      )}
    </li>
  );
}

function EmptyState({ filter, q }: { filter: OrderFilterId; q: string }) {
  const label = filterById(filter).label.toLowerCase();
  return (
    <KitEmptyState
      title={
        q
          ? filter === "todos"
            ? `Nenhum pedido com “${q}”.`
            : `Nenhum pedido com “${q}” em “${label}”.`
          : filterById(filter).empty
      }
      action={
        q ? (
          <ButtonLink href={hrefFor(filter, "")} variant="secondary" size="sm">
            Limpar a busca
          </ButtonLink>
        ) : filter !== "todos" ? (
          <ButtonLink href="/pedidos" variant="secondary" size="sm">
            Ver todos os pedidos
          </ButtonLink>
        ) : (
          <ButtonLink href="/#vitrine" variant="brand" size="sm">
            Escolher um avatar
          </ButtonLink>
        )
      }
    />
  );
}
