import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { restartConsentAction } from "@/app/actions";
import { idParam, loadCreatorArea, creatorOrders } from "@/app/criador/data";
import { ActionButton } from "@/components/client";
import { AreaSkeleton, CreatorHeader, ForeignCreator, licenseStatus, NoCreator } from "@/components/creator/Area";
import { creatorHref, monthEarningsCents, needsApproval } from "@/components/creator/orders";
import { OrderRow } from "@/components/creator/OrderCards";
import { Badge, ButtonLink, EmptyState, hintClass, PageShell, Panel, SectionHeader, Stat } from "@/components/kit";
import { latestConsent } from "@/lib/consent";
import { creatorStats, earnedShareCents } from "@/lib/market";
import { formatMinutes } from "@/lib/pricing";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";

export const metadata: Metadata = { title: "Painel do criador", robots: { index: false } };

/** Painel do criador: os números, o que precisa dele agora e atalhos. `/criador?id=X` escolhe o avatar. */
export default function CreatorDashboard({ searchParams }: PageProps<"/criador">) {
  return (
    <PageShell>
      <Suspense fallback={<AreaSkeleton />}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const PATH = "/criador";
/** Quantos pedidos a aprovar e do histórico o painel mostra; o resto fica em Pedidos. */
const PREVIEW = 3;
const RECENT = 5;

async function Dashboard({ searchParams }: { searchParams: PageProps<"/criador">["searchParams"] }) {
  await connection();
  const area = await loadCreatorArea(idParam((await searchParams).id));
  if (area.kind === "none") return <NoCreator />;
  if (area.kind === "foreign") return <ForeignCreator creator={area.creator} listed={area.listed} path={PATH} />;
  const { creator, listed } = area;

  const [orders, money, consent] = await Promise.all([
    creatorOrders(creator),
    moneyFormatter(),
    latestConsent(creator.id),
  ]);
  // O repasse ao criador é em reais (Pix): os valores saem em reais.
  const brl = money.brl;
  const stats = creatorStats(orders);
  const license = licenseStatus(creator, consent);
  const toApprove = orders.filter(needsApproval);
  const recent = orders.filter((o) => !needsApproval(o)).slice(0, RECENT);
  const videosMade = orders.filter((o) => o.status === "ready" && o.kind === "video").length;
  const livesMade = orders.filter((o) => o.status === "ready" && o.kind === "live").length;
  const month = monthEarningsCents(orders, earnedShareCents);
  const href = (path: string, extra?: Record<string, string>) => creatorHref(path, creator.id, extra);
  const consentMissing = creator.consentStatus === "pending" && consent?.status !== "review" && !creator.demo;
  const needsYou = toApprove.length + (consentMissing ? 1 : 0);

  return (
    <>
      <CreatorHeader
        creator={creator}
        listed={listed}
        path={PATH}
        eyebrow="Painel do criador"
        title={creator.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            {creator.handle}
            <Badge tone={license.tone}>Licença {license.label.toLowerCase()}</Badge>
          </span>
        }
        actions={
          creator.licenseActive ? (
            <ButtonLink href={`/avatares/${creator.id}`} variant="secondary" size="sm">
              Ver página pública
            </ButtonLink>
          ) : undefined
        }
      />

      <section aria-label="Resumo" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4 [&>*]:min-w-0">
        <Stat
          label="Para aprovar"
          value={stats.awaitingApproval}
          hint={stats.awaitingApproval ? "Cada roteiro espera você." : "Nada esperando você."}
        />
        <Stat
          label="Vídeos feitos"
          value={videosMade}
          hint={livesMade ? `E ${livesMade} live(s) liberada(s).` : "Vídeos prontos com o seu avatar."}
        />
        <Stat
          label="Ganho no mês"
          value={<span className="block text-xl text-emerald-700 sm:text-3xl">{brl(month)}</span>}
          hint={`${brl(stats.earnedCents)} no total · ${brl(stats.pendingCents)} a receber`}
        />
        <Stat label="Licença" value={<span className="block text-xl sm:text-3xl">{license.label}</span>} hint={license.detail} />
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8">
        <div className="grid min-w-0 content-start gap-6">
          <Panel>
            <SectionHeader
              title={
                <span className="inline-flex items-center gap-2">
                  Precisa de você
                  {needsYou > 0 && <Badge tone="brand">{needsYou}</Badge>}
                </span>
              }
              description="Os pedidos pagos esperam a sua aprovação para virar vídeo."
              action={
                toApprove.length > 0 ? (
                  <ButtonLink href={href("/criador/pedidos", { aba: "aprovar" })} variant="primary" size="sm">
                    Aprovar pedidos
                  </ButtonLink>
                ) : undefined
              }
            />
            {needsYou === 0 ? (
              <EmptyState title="Tudo em dia" description="Quando uma loja pagar um pedido com o seu avatar, ele aparece aqui." />
            ) : (
              <ul className="grid gap-2">
                {consentMissing && (
                  <li className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-amber-50 px-4 py-3 ring-1 ring-amber-200">
                    <span className="min-w-0">
                      <span className="block font-semibold text-amber-950">Grave o vídeo de consentimento</span>
                      <span className="block text-xs text-amber-900/80">Até lá, o avatar não aparece para ninguém.</span>
                    </span>
                    <ActionButton action={restartConsentAction.bind(null, creator.id)} label="Gravar agora" variant="primary" />
                  </li>
                )}
                {toApprove.slice(0, PREVIEW).map((o) => (
                  <li key={o.id}>
                    <Link
                      href={`${href("/criador/pedidos", { aba: "aprovar" })}#pedido-${o.id}`}
                      className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 rounded-2xl bg-white px-4 py-3 ring-1 ring-black/10 transition hover:ring-brand-2/50 focus-visible:outline-2 focus-visible:outline-brand-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-semibold text-ink">{o.productName}</span>
                        <span className="block truncate text-xs text-muted">
                          {o.kind === "live" ? "Live" : "Vídeo"} de {o.sellerName} · {MARKETPLACE_LABEL[o.marketplace]} ·{" "}
                          {formatMinutes(o.billedMinutes)}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-bold text-emerald-700 tabular-nums">+{brl(o.creatorShareCents)}</span>
                        <span className="block text-xs font-semibold text-brand-2">Revisar →</span>
                      </span>
                    </Link>
                  </li>
                ))}
                {toApprove.length > PREVIEW && (
                  <li className={`px-1 pt-1 ${hintClass}`}>
                    E mais {toApprove.length - PREVIEW}.{" "}
                    <Link href={href("/criador/pedidos", { aba: "aprovar" })} className="font-semibold text-brand-2 hover:underline">
                      Ver todos
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </Panel>

          <Panel>
            <SectionHeader
              title="Últimos pedidos"
              action={
                <Link href={href("/criador/pedidos", { aba: "andamento" })} className="text-sm font-semibold text-brand-2 hover:underline">
                  Ver todos
                </Link>
              }
            />
            {recent.length === 0 ? (
              <EmptyState title="Nenhum pedido ainda" description="As lojas contratam o seu avatar pela sua página pública." />
            ) : (
              <ul className="-mx-3 divide-y divide-black/5">
                {recent.map((o) => (
                  <OrderRow key={o.id} order={o} amount={o.selfUse ? brl(o.amountCents) : brl(o.creatorShareCents)} />
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="grid content-start gap-6">
          <Panel>
            <SectionHeader title="Atalhos" />
            <nav aria-label="Atalhos do criador" className="grid gap-2">
              <Shortcut href={href("/criador/estudio")} title="Estúdio" text="Grave o seu avatar falando um roteiro, ao vivo, ou você na câmera." />
              <Shortcut href={href("/criador/avatar")} title="Meu avatar" text="Rosto, gravação e como o avatar grava." />
              <Shortcut href={`${href("/criador/avatar")}#uso-proprio`} title="Usar o meu avatar" text="Vídeo ou live para os seus produtos." />
              <Shortcut href={href("/criador/perfil")} title="Perfil e licença" text="Bio, preço por minuto e o que não divulga." />
              {creator.licenseActive && (
                <Shortcut href={`/avatares/${creator.id}`} title="Página pública" text="Onde as lojas contratam você." />
              )}
              <Shortcut href="/criador/novo" title="Licenciar outro avatar" text="Outro rosto, outra licença." />
            </nav>
          </Panel>
          <p className={`px-2 ${hintClass}`}>
            Você recebe a licença de cada minuto inteira, no Pix. Nenhum vídeo sai sem a sua aprovação, a não ser que você
            ligue a pré-aprovação no Perfil.
          </p>
        </aside>
      </div>
    </>
  );
}

function Shortcut({ href, title, text }: { href: string; title: string; text: string }) {
  return (
    <Link
      href={href}
      className="group flex items-center justify-between gap-3 rounded-2xl bg-white px-4 py-3 ring-1 ring-black/10 transition hover:ring-brand-2/50 focus-visible:outline-2 focus-visible:outline-brand-2"
    >
      <span className="min-w-0">
        <span className="block font-semibold text-ink">{title}</span>
        <span className="block text-xs text-muted">{text}</span>
      </span>
      <span aria-hidden className="text-muted transition group-hover:translate-x-0.5 group-hover:text-brand-2">
        →
      </span>
    </Link>
  );
}
