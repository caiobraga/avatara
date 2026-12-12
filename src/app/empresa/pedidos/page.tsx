import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { OrderStatusBadge } from "@/components/company/Shell";
import {
  buttonClass,
  ButtonLink,
  EmptyState,
  hintClass,
  inputClass,
  labelClass,
  PageHeader,
  PageShell,
  Panel,
  selectClass,
} from "@/components/kit";
import { companyOrSignup } from "@/lib/company";
import { companyOrders, type CompanyOrderRow } from "@/lib/company-data";
import {
  filterOrders,
  formatDay,
  ORDER_SORTS,
  ORDER_TABS,
  orderQueryHref,
  parseOrderQuery,
  type OrderTab,
} from "@/lib/company-rules";
import { PROVIDERS } from "@/lib/providers";
import { moneyFormatter } from "@/lib/region";

/**
 * Todos os pedidos da empresa. Aba, busca, ordem e página ficam na URL
 * (?status=&busca=&ordem=&pagina=, lib/company-rules.ts): sobrevivem a
 * recarregar e a compartilhar. Tabela no computador, cartões no celular.
 */
export const metadata: Metadata = { title: "Pedidos da empresa", robots: { index: false } };

const kindLabel = (o: CompanyOrderRow) => (o.kind === "live" ? "Live" : PROVIDERS[o.provider].label);

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2";

export default async function CompanyOrdersPage({ searchParams }: PageProps<"/empresa/pedidos">) {
  await connection();
  const company = await companyOrSignup();
  const query = parseOrderQuery(await searchParams);
  const [all, money] = await Promise.all([companyOrders(company.id), moneyFormatter()]);
  const view = filterOrders(all, query);
  const filtered = Boolean(query.q) || query.sort !== "recentes";

  return (
    <PageShell>
      <PageHeader
        eyebrow={company.name}
        title="Pedidos"
        description="Os vídeos e as lives da empresa, do Pix ao vídeo pronto."
        actions={
          <ButtonLink href="/#vitrine" variant="brand">
            Pedir um vídeo
          </ButtonLink>
        }
      />

      <div className="space-y-4">
        <nav aria-label="Filtrar por status" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {(Object.keys(ORDER_TABS) as OrderTab[]).map((tab) => {
            const on = tab === query.tab;
            return (
              <Link
                key={tab}
                href={orderQueryHref(query, { tab })}
                aria-current={on ? "page" : undefined}
                className={`flex items-center gap-2 whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition ${focusRing} ${
                  on ? "bg-ink text-white" : "bg-white text-stone-600 ring-1 ring-black/10 hover:text-ink hover:ring-black/20"
                }`}
              >
                {ORDER_TABS[tab].label}
                <span
                  className={`min-w-5 rounded-full px-1.5 text-center text-xs tabular-nums ${
                    on ? "bg-white/20 text-white" : "bg-stone-100 text-stone-600"
                  }`}
                >
                  {view.counts[tab]}
                </span>
              </Link>
            );
          })}
        </nav>

        {/* GET simples: os filtros ficam na URL e sobrevivem a recarregar e a compartilhar. */}
        <form
          method="get"
          action="/empresa/pedidos"
          role="search"
          className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-end"
        >
          {query.tab !== "todos" && <input type="hidden" name="status" value={query.tab} />}
          <label className="grid gap-1.5">
            <span className={labelClass}>Buscar</span>
            <input
              type="search"
              name="busca"
              defaultValue={query.q}
              maxLength={80}
              placeholder="Produto ou avatar"
              className={inputClass}
            />
          </label>
          <label className="grid gap-1.5">
            <span className={labelClass}>Ordem</span>
            <select name="ordem" defaultValue={query.sort} className={selectClass}>
              {Object.entries(ORDER_SORTS).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" className={buttonClass("primary")}>
              Aplicar
            </button>
            {filtered && (
              <Link href={orderQueryHref(query, { q: "", sort: "recentes" })} className={buttonClass("ghost")}>
                Limpar
              </Link>
            )}
          </div>
        </form>
      </div>

      {all.length === 0 ? (
        <EmptyState
          title="A empresa ainda não tem pedidos"
          description="Escolha um avatar e peça o primeiro vídeo. Pedidos feitos antes neste navegador podem ser trazidos no painel."
          action={
            <ButtonLink href="/#vitrine" variant="brand" size="sm">
              Ver os avatares
            </ButtonLink>
          }
        />
      ) : view.items.length === 0 ? (
        <EmptyState
          title="Nenhum pedido com estes filtros"
          action={
            <ButtonLink href="/empresa/pedidos" variant="secondary" size="sm">
              Ver todos os pedidos
            </ButtonLink>
          }
        />
      ) : (
        <section aria-labelledby="lista-pedidos" className="space-y-4">
          <p id="lista-pedidos" role="status" className={hintClass}>
            {view.total === 1 ? "1 pedido" : `${view.total} pedidos`}
            {view.pages > 1 && ` · página ${view.page} de ${view.pages}`}
          </p>

          {/* Computador: tabela. */}
          <Panel padding="sm" className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Pedidos da empresa</caption>
              <thead>
                <tr className="text-xs font-semibold uppercase tracking-wider text-muted">
                  <th scope="col" className="px-3 pb-3 pt-1 font-semibold">
                    Pedido
                  </th>
                  <th scope="col" className="px-3 pb-3 pt-1 font-semibold">
                    Data
                  </th>
                  <th scope="col" className="px-3 pb-3 pt-1 font-semibold">
                    Status
                  </th>
                  <th scope="col" className="px-3 pb-3 pt-1 text-right font-semibold">
                    Valor
                  </th>
                  <th scope="col" className="px-3 pb-3 pt-1">
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 border-t border-black/5">
                {view.items.map((o) => (
                  <tr key={o.id} className="transition hover:bg-black/[0.02]">
                    <td className="px-3 py-3">
                      <Link href={`/pedidos/${o.id}`} className={`flex items-center gap-3 rounded-xl ${focusRing}`}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                        <img src={o.creatorImageUrl} alt="" className="size-10 shrink-0 rounded-xl object-cover object-top" />
                        <span className="min-w-0">
                          <span className="block max-w-xs truncate font-semibold text-ink lg:max-w-sm">{o.productName}</span>
                          <span className={`block truncate ${hintClass}`}>
                            {o.creatorName} · {kindLabel(o)}
                          </span>
                        </span>
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 tabular-nums text-stone-600">{formatDay(o.createdAt)}</td>
                    <td className="px-3 py-3">
                      <OrderStatusBadge status={o.status} kind={o.kind} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums text-ink">
                      {money.fmt(o.amountCents)}
                    </td>
                    <td className="px-3 py-3 text-right">
                      {o.kind === "video" && (
                        <ButtonLink
                          href={`/avatares/${o.creatorId}?pedido=${o.id}`}
                          variant="ghost"
                          size="sm"
                          aria-label={`Pedir de novo: ${o.productName}`}
                        >
                          Pedir de novo
                        </ButtonLink>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          {/* Celular: cartões. */}
          <ul className="grid gap-3 md:hidden">
            {view.items.map((o) => (
              <li key={o.id}>
                <Panel as="article" padding="sm" className="space-y-3">
                  <Link href={`/pedidos/${o.id}`} className={`flex items-center gap-3 rounded-xl ${focusRing}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                    <img src={o.creatorImageUrl} alt="" className="size-12 shrink-0 rounded-2xl object-cover object-top" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{o.productName}</span>
                      <span className={`block truncate ${hintClass}`}>
                        {o.creatorName} · {kindLabel(o)} · {formatDay(o.createdAt)}
                      </span>
                    </span>
                  </Link>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <OrderStatusBadge status={o.status} kind={o.kind} />
                    <span className="font-semibold tabular-nums text-ink">{money.fmt(o.amountCents)}</span>
                  </div>
                  {o.kind === "video" && (
                    <ButtonLink
                      href={`/avatares/${o.creatorId}?pedido=${o.id}`}
                      variant="secondary"
                      size="sm"
                      className="w-full"
                      aria-label={`Pedir de novo: ${o.productName}`}
                    >
                      Pedir de novo
                    </ButtonLink>
                  )}
                </Panel>
              </li>
            ))}
          </ul>

          {view.pages > 1 && (
            <nav aria-label="Páginas" className="flex items-center justify-between gap-2">
              {view.page > 1 ? (
                <ButtonLink href={orderQueryHref(query, { page: view.page - 1 })} variant="secondary" size="sm">
                  ← Anteriores
                </ButtonLink>
              ) : (
                <span />
              )}
              <span className={`${hintClass} tabular-nums`}>
                {view.page} / {view.pages}
              </span>
              {view.page < view.pages ? (
                <ButtonLink href={orderQueryHref(query, { page: view.page + 1 })} variant="secondary" size="sm">
                  Próximos →
                </ButtonLink>
              ) : (
                <span />
              )}
            </nav>
          )}
        </section>
      )}
    </PageShell>
  );
}
