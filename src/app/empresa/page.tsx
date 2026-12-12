import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ClaimOrdersButton } from "@/components/company/CompanyControls";
import { CompanyLogo, OrderStatusBadge } from "@/components/company/Shell";
import {
  bodyClass,
  ButtonLink,
  EmptyState,
  hintClass,
  Notice,
  PageHeader,
  PageShell,
  Panel,
  SectionHeader,
  Stat,
} from "@/components/kit";
import { companyOrSignup } from "@/lib/company";
import { activeProductCount, companyOrders, unclaimedOrderCount, type CompanyOrderRow } from "@/lib/company-data";
import { companySummary, formatDay } from "@/lib/company-rules";
import { isAccountCompany } from "@/lib/ids";
import { PROVIDERS } from "@/lib/providers";
import { moneyFormatter } from "@/lib/region";
import { myOrderIds } from "@/lib/visitor";

/**
 * O painel da empresa: números do mês, o que precisa dela, os pedidos recentes,
 * os primeiros passos (até a empresa ter produto, pedido e logo) e atalhos.
 * Sem empresa neste navegador, vai para o cadastro (/empresa/nova).
 */
export const metadata: Metadata = { title: "Painel da empresa", robots: { index: false } };

const NEEDS_YOU: Partial<Record<CompanyOrderRow["status"], string>> = {
  awaiting_payment: "Pagar o pedido",
  failed: "Tentar de novo",
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const rowLink =
  "rounded-2xl transition hover:bg-black/[0.03] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-2";

export default async function CompanyPanelPage({ searchParams }: PageProps<"/empresa">) {
  await connection();
  const company = await companyOrSignup();
  const withAccount = isAccountCompany(company.id);
  const sp = await searchParams;
  const welcome = one(sp.bemvindo) === "1";
  const logoFailed = one(sp.logo) === "0";

  const [list, money, browserIds, products] = await Promise.all([
    companyOrders(company.id),
    moneyFormatter(),
    myOrderIds(),
    activeProductCount(company.id),
  ]);
  const unclaimed = await unclaimedOrderCount(browserIds);
  const summary = companySummary(list);
  const needsYou = list.filter((o) => o.status in NEEDS_YOU);
  const recent = list.slice(0, 5);

  const stats = [
    { label: "Em andamento", value: String(summary.inProgress), href: "/empresa/pedidos?status=andamento" },
    { label: "Esperando o pagamento", value: String(summary.awaitingPayment), href: "/empresa/pedidos?status=pagamento" },
    { label: "Vídeos prontos", value: String(summary.ready), href: "/empresa/pedidos?status=prontos" },
    { label: "Gasto neste mês", value: money.brl(summary.spentThisMonthCents), href: null },
  ];

  const firstSteps = [
    {
      done: products > 0,
      title: "Cadastre um produto",
      text: "Nome, preço, detalhes e foto. Depois é só escolher o avatar.",
      href: "/empresa/produtos/novo",
      cta: "Novo produto",
    },
    {
      done: list.length > 0,
      title: "Peça o primeiro vídeo",
      text: "Escolha um avatar na vitrine e pague por Pix, cartão ou boleto.",
      href: "/#vitrine",
      cta: "Ver os avatares",
    },
    {
      done: Boolean(company.logoUrl),
      title: "Mande o logo",
      text: "Deixa o painel com a cara da loja.",
      href: "/empresa/perfil",
      cta: "Abrir o perfil",
    },
  ];
  const showFirstSteps = welcome || firstSteps.some((s) => !s.done);

  const shortcuts = [
    { href: "/#vitrine", label: "Pedir um vídeo", hint: "Escolha o avatar na vitrine" },
    { href: "/empresa/produtos/novo", label: "Cadastrar um produto", hint: "Para pedir sem digitar tudo" },
    { href: "/empresa/produtos", label: "Ver os produtos", hint: products === 1 ? "1 no catálogo" : `${products} no catálogo` },
    {
      href: "/empresa/pedidos?status=prontos",
      label: "Vídeos prontos",
      hint: summary.ready === 1 ? "1 pronto para baixar" : `${summary.ready} prontos para baixar`,
    },
    withAccount
      ? { href: "/conta", label: "Minha conta", hint: "Trocar a senha ou sair" }
      : { href: "/empresa/perfil#acesso", label: "Abrir em outro navegador", hint: "Link de acesso de 24 horas" },
    { href: "/empresa/perfil", label: "Dados e logo", hint: "Nome, CNPJ e contato" },
  ];

  return (
    <PageShell>
      {welcome && (
        <Notice tone="success">
          <b className="font-semibold">Pronto, {company.name} está criada.</b>{" "}
          {withAccount
            ? "Use seu e-mail e sua senha para abrir o painel em qualquer aparelho."
            : "Para abrir o painel em outro aparelho, crie um link de acesso no Perfil."}
        </Notice>
      )}
      {logoFailed && (
        <Notice tone="warning">
          Não deu para guardar o logo agora. Mande de novo em{" "}
          <Link href="/empresa/perfil" className="font-semibold underline">
            Perfil
          </Link>
          .
        </Notice>
      )}

      <PageHeader
        media={<CompanyLogo name={company.name} logoUrl={company.logoUrl} size="size-14 sm:size-16" />}
        eyebrow="Painel da empresa"
        title={company.name}
        actions={
          <>
            <ButtonLink href="/empresa/produtos/novo" variant="secondary">
              Novo produto
            </ButtonLink>
            <ButtonLink href="/#vitrine" variant="brand">
              Pedir um vídeo
            </ButtonLink>
          </>
        }
      />

      {unclaimed > 0 && (
        <Panel className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 max-w-xl space-y-1">
            <p className="font-semibold text-ink">
              Este navegador tem {unclaimed === 1 ? "1 pedido" : `${unclaimed} pedidos`} fora da empresa
            </p>
            <p className={bodyClass}>
              Estão em Meus pedidos. Traga para a empresa para ver tudo aqui e abrir em outros navegadores dela.
            </p>
          </div>
          <ClaimOrdersButton count={unclaimed} />
        </Panel>
      )}

      <section aria-label="Números da empresa" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {stats.map((s) =>
          s.href ? (
            <Link
              key={s.label}
              href={s.href}
              className="group block rounded-[28px] transition duration-200 hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 [&>*]:h-full"
            >
              <Stat label={s.label} value={s.value} hint={<span className="group-hover:text-ink">Ver os pedidos →</span>} />
            </Link>
          ) : (
            <div key={s.label} className="[&>*]:h-full">
              <Stat label={s.label} value={s.value} hint="Pedidos pagos neste mês." />
            </div>
          ),
        )}
      </section>

      {showFirstSteps && (
        <Panel>
          <SectionHeader title="Primeiros passos" description="Três coisas para a área ficar pronta para o dia a dia." />
          <ol className="grid gap-3 md:grid-cols-3">
            {firstSteps.map((s, i) => (
              <li
                key={s.title}
                className={`flex flex-col gap-3 rounded-3xl p-4 ring-1 ${
                  s.done ? "bg-emerald-50/60 ring-emerald-200" : "bg-white ring-black/5"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    aria-hidden
                    className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white ${
                      s.done ? "bg-emerald-500" : "bg-brand"
                    }`}
                  >
                    {s.done ? "✓" : i + 1}
                  </span>
                  <p className="font-semibold text-ink">
                    {s.title}
                    {s.done && <span className="sr-only"> (feito)</span>}
                  </p>
                </div>
                <p className={`flex-1 ${hintClass}`}>{s.text}</p>
                {!s.done && (
                  <ButtonLink href={s.href} variant="secondary" size="sm" className="w-fit">
                    {s.cta}
                  </ButtonLink>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <Panel>
            <SectionHeader
              title={`Precisa de você${needsYou.length ? ` (${needsYou.length})` : ""}`}
              description="Pedidos esperando o Pix ou uma nova tentativa."
            />
            {needsYou.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted">
                <span aria-hidden className="grid size-5 place-items-center rounded-full bg-emerald-500 text-[10px] text-white">
                  ✓
                </span>
                Nada esperando você agora.
              </p>
            ) : (
              <ul className="-my-3 divide-y divide-black/5">
                {needsYou.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                    <div className="mr-auto min-w-0">
                      <p className="truncate font-semibold text-ink">{o.productName}</p>
                      <p className={hintClass}>
                        {o.creatorName} · <span className="tabular-nums">{money.fmt(o.amountCents)}</span>
                      </p>
                    </div>
                    <OrderStatusBadge status={o.status} kind={o.kind} />
                    <ButtonLink href={`/pedidos/${o.id}`} size="sm">
                      {NEEDS_YOU[o.status]}
                    </ButtonLink>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel>
            <SectionHeader
              title="Pedidos recentes"
              action={
                list.length > 0 ? (
                  <ButtonLink href="/empresa/pedidos" variant="ghost" size="sm">
                    Ver todos ({list.length}) →
                  </ButtonLink>
                ) : undefined
              }
            />
            {recent.length === 0 ? (
              <EmptyState
                title="Nenhum pedido ainda"
                description="Escolha um avatar na vitrine, ou cadastre um produto para pedir mais rápido."
                action={
                  <ButtonLink href="/#vitrine" variant="brand" size="sm">
                    Ver os avatares
                  </ButtonLink>
                }
              />
            ) : (
              <ul className="-my-2 divide-y divide-black/5">
                {recent.map((o) => (
                  <li key={o.id}>
                    <Link href={`/pedidos/${o.id}`} className={`-mx-2 flex items-center gap-3 px-2 py-3 ${rowLink}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                      <img src={o.creatorImageUrl} alt="" className="size-11 shrink-0 rounded-2xl object-cover object-top" />
                      <div className="mr-auto min-w-0">
                        <p className="truncate font-semibold text-ink">{o.productName}</p>
                        <p className={`truncate ${hintClass}`}>
                          {o.creatorName} · {o.kind === "live" ? "Live" : PROVIDERS[o.provider].label} ·{" "}
                          {formatDay(o.createdAt)}
                        </p>
                      </div>
                      <OrderStatusBadge status={o.status} kind={o.kind} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <Panel as="aside" className="lg:sticky lg:top-24">
          <SectionHeader title="Atalhos" />
          <nav aria-label="Atalhos da empresa" className="-mx-2 -my-1 grid">
            {shortcuts.map((a) => (
              <Link
                key={a.href}
                href={a.href}
                className={`group flex items-center justify-between gap-3 px-2 py-2.5 ${rowLink}`}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">{a.label}</span>
                  <span className={`block truncate ${hintClass}`}>{a.hint}</span>
                </span>
                <span aria-hidden className="text-muted transition group-hover:translate-x-0.5 group-hover:text-ink">
                  →
                </span>
              </Link>
            ))}
          </nav>
        </Panel>
      </div>
    </PageShell>
  );
}
