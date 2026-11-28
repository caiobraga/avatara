import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { approveOrderAction, rejectOrderAction } from "@/app/actions";
import { ActionButton, RejectButton } from "@/components/client";
import { CreatorSettings } from "@/components/CreatorForms";
import { Card, StatusPill } from "@/components/ui";
import { latestConsent } from "@/lib/consent";
import { creatorStats, listAllCreators, listOrders } from "@/lib/market";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script";

export default function CreatorDashboard({ searchParams }: PageProps<"/criador">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense fallback={<div className="h-[600px] animate-pulse rounded-3xl bg-stone-200/60" />}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Dashboard({ searchParams }: { searchParams: PageProps<"/criador">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const all = await listAllCreators();
  const creator = all.find((c) => c.id === params.id) ?? all[0];

  if (!creator) {
    return (
      <Card className="text-center">
        <p className="text-stone-600">Nenhum criador ainda.</p>
        <Link href="/criador/novo" className="mt-3 inline-block rounded-full bg-ink px-5 py-2.5 text-white">
          Licenciar meu avatar
        </Link>
      </Card>
    );
  }

  const [stats, orders, money, consent] = await Promise.all([
    creatorStats(creator.id),
    listOrders({ creatorId: creator.id }),
    moneyFormatter(),
    latestConsent(creator.id),
  ]);
  const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const license =
    creator.consentStatus === "pending"
      ? {
          label: consent?.status === "review" ? "Em conferência" : "Falta o vídeo",
          tone: "text-amber-700",
          detail:
            consent?.status === "review"
              ? `vídeo recebido em ${day(consent.submittedAt ?? consent.createdAt)}`
              : "grave o vídeo de consentimento",
        }
      : creator.consentStatus === "revoked"
        ? {
            label: "Revogada",
            tone: "text-red-700",
            detail: consent?.revokedAt ? `em ${day(consent.revokedAt)}; rosto apagado` : "rosto apagado",
          }
        : {
            label: creator.licenseActive ? "Ativa" : "Pausada",
            tone: creator.licenseActive ? "" : "text-red-700",
            detail: `consentimento em vídeo em ${day(creator.consentAt)} (termos v${creator.consentVersion})`,
          };
  // O repasse ao criador é em reais (Pix): mostramos em reais.
  const formatBRL = money.brl;
  const toApprove = orders.filter((o) => o.status === "awaiting_creator");
  const history = orders.filter((o) => o.status !== "awaiting_creator");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
        <img src={creator.imageUrl} alt="" className="size-14 rounded-2xl object-cover ring-1 ring-black/5" />
        <div className="mr-auto">
          <p className="text-sm text-stone-500">Painel do criador · demo sem login</p>
          <h1 className="text-2xl font-semibold tracking-tight">{creator.name}</h1>
        </div>
        <nav className="flex flex-wrap gap-1 text-sm">
          {all.map((c) => (
            <Link
              key={c.id}
              href={`/criador?id=${c.id}`}
              className={`rounded-full px-3 py-1 ring-1 ring-black/10 ${c.id === creator.id ? "bg-ink text-white" : "bg-white"}`}
            >
              {c.name.split(" ")[0]}
            </Link>
          ))}
          <Link href="/criador/novo" className="rounded-full px-3 py-1 text-brand-2 ring-1 ring-brand-2/30">
            + Novo
          </Link>
        </nav>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <p className="text-sm text-stone-500">Ganho com vídeos entregues</p>
          <p className="text-2xl font-semibold text-emerald-700">{formatBRL(stats.earnedCents)}</p>
          <p className="text-xs text-stone-400">{stats.earnedCount} vídeo(s)</p>
        </Card>
        <Card>
          <p className="text-sm text-stone-500">A receber (pago, em andamento)</p>
          <p className="text-2xl font-semibold">{formatBRL(stats.pendingCents)}</p>
          <p className="text-xs text-stone-400">{stats.pendingCount} pedido(s)</p>
        </Card>
        <Card>
          <p className="text-sm text-stone-500">Licença</p>
          <p className={`text-2xl font-semibold ${license.tone}`}>{license.label}</p>
          <p className="text-xs text-stone-400">{license.detail}</p>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="space-y-4">
            <h2 className="text-lg font-semibold">Para aprovar ({toApprove.length})</h2>
            {toApprove.length === 0 && <p className="text-sm text-stone-500">Nada esperando você.</p>}
            {toApprove.map((o) => (
              <div key={o.id} className="space-y-3 rounded-2xl bg-stone-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {o.productName} <span className="font-normal text-stone-500">· {MARKETPLACE_LABEL[o.marketplace]}</span>
                  </p>
                  <span className="text-sm font-semibold text-emerald-700">+{formatBRL(o.creatorShareCents)}</span>
                </div>
                <p className="text-sm text-stone-500">De {o.sellerName} · categoria: {o.script?.categoria}</p>
                <blockquote className="border-l-4 border-brand-2/40 pl-3 text-[15px] leading-relaxed">
                  {o.script?.fala}
                </blockquote>
                {o.script && o.script.alertas.length > 0 && (
                  <p className="text-xs text-amber-800">Ajustes da revisão: {o.script.alertas.join(" · ")}</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <ActionButton action={approveOrderAction.bind(null, o.id)} label="Aprovar e gerar vídeo" variant="primary" />
                  <RejectButton action={rejectOrderAction.bind(null, o.id)} />
                </div>
              </div>
            ))}
          </Card>

          <Card>
            <h2 className="mb-2 text-lg font-semibold">Histórico</h2>
            {history.length === 0 ? (
              <p className="text-sm text-stone-500">Nenhum pedido ainda.</p>
            ) : (
              <ul className="divide-y divide-black/5">
                {history.map((o) => (
                  <li key={o.id}>
                    <Link href={`/pedidos/${o.id}`} className="flex flex-wrap items-center gap-2 py-3 hover:opacity-80">
                      <span className="mr-auto">
                        {o.productName} <span className="text-sm text-stone-500">· {o.sellerName}</span>
                      </span>
                      <span className="text-sm">{formatBRL(o.creatorShareCents)}</span>
                      <StatusPill status={o.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <Card className="h-fit">
          <h2 className="mb-3 text-lg font-semibold">Minha licença</h2>
          <CreatorSettings creator={creator} price={(creator.priceCents / 100).toFixed(2).replace(".", ",")} />
        </Card>
      </div>
    </div>
  );
}
