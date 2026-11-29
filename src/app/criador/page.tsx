import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { approveOrderAction, rejectOrderAction, renewTwinConsentAction, retryTwinAction } from "@/app/actions";
import { canManageCreator } from "@/app/criador/access";
import { ActionButton, RejectButton } from "@/components/client";
import { CreatorSettings } from "@/components/CreatorForms";
import { OrderForm } from "@/components/OrderForm";
import { Card, StatusPill } from "@/components/ui";
import type { Creator } from "@/db/schema";
import { latestConsent } from "@/lib/consent";
import { heygenConfigured } from "@/lib/heygen";
import { selfUsePrice } from "@/lib/self-use";
import { syncTwin } from "@/lib/twin";
import { consentLinkExpired } from "@/lib/twin-state";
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
  const found = all.find((c) => c.id === params.id) ?? all[0];

  if (!found) {
    return (
      <Card className="text-center">
        <p className="text-stone-600">Nenhum criador ainda.</p>
        <Link href="/criador/novo" className="mt-3 inline-block rounded-full bg-ink px-5 py-2.5 text-white">
          Licenciar meu avatar
        </Link>
      </Card>
    );
  }

  // Relê a HeyGen enquanto o gêmeo treina ou espera a confirmação.
  const creator = await syncTwin(found);
  const [stats, orders, money, consent, canManage] = await Promise.all([
    creatorStats(creator.id),
    listOrders({ creatorId: creator.id }),
    moneyFormatter(),
    latestConsent(creator.id),
    canManageCreator(creator),
  ]);
  const canUseOwn = canManage && creator.consentStatus === "accepted" && creator.licenseActive;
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
  const toApprove = orders.filter((o) => o.status === "awaiting_creator" && !o.selfUse);
  const history = orders.filter((o) => o.status !== "awaiting_creator" || o.selfUse);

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
          {canUseOwn && (
            <Card className="space-y-3">
              <div>
                <h2 className="text-lg font-semibold">Use o seu avatar</h2>
                <p className="text-sm text-stone-600">
                  Faça vídeos do seu avatar para os seus próprios produtos por{" "}
                  <strong>{formatBRL(selfUsePrice(creator.priceCents))}</strong> cada, em vez dos{" "}
                  {formatBRL(creator.priceCents)} que os vendedores pagam. Sem aprovação: o vídeo sai logo após o Pix.
                </p>
              </div>
              <details className="group rounded-2xl bg-stone-50 p-4">
                <summary className="cursor-pointer text-sm font-medium">Pedir um vídeo para mim</summary>
                <div className="mt-4">
                  <OrderForm
                    creatorId={creator.id}
                    creatorName={creator.name}
                    selfUsePrice={formatBRL(selfUsePrice(creator.priceCents))}
                  />
                </div>
              </details>
            </Card>
          )}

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
                        {o.productName}{" "}
                        <span className="text-sm text-stone-500">· {o.selfUse ? "para você" : o.sellerName}</span>
                      </span>
                      <span className="text-sm">
                        {o.selfUse ? `uso próprio, ${formatBRL(o.amountCents)}` : formatBRL(o.creatorShareCents)}
                      </span>
                      <StatusPill status={o.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="h-fit space-y-6">
        {heygenConfigured() && creator.consentStatus === "accepted" && (
          <TwinCard creator={creator} canManage={canManage} />
        )}
        <Card className="h-fit">
          <h2 className="mb-3 text-lg font-semibold">Minha licença</h2>
          <CreatorSettings creator={creator} price={(creator.priceCents / 100).toFixed(2).replace(".", ",")} />
        </Card>
        </div>
      </div>
    </div>
  );
}

/** O avatar dos vídeos (gêmeo digital da HeyGen): treino, confirmação na HeyGen e falhas. */
function TwinCard({ creator, canManage }: { creator: Creator; canManage: boolean }) {
  const refresh = (
    <Link href={`/criador?id=${creator.id}`} className="text-sm text-brand-2 underline-offset-2 hover:underline">
      Atualizar
    </Link>
  );
  const body = (() => {
    switch (creator.twinStatus) {
      case "training":
        return (
          <>
            <p className="text-sm text-stone-600">
              A HeyGen está treinando o seu rosto e a sua voz. Costuma levar alguns minutos.
            </p>
            {refresh}
          </>
        );
      case "consent": {
        const expired = consentLinkExpired(creator.twinConsentExpiresAt);
        return (
          <>
            <p className="text-sm text-stone-600">
              Falta um passo: a HeyGen pede que você mesmo confirme, gravando uma frase curta pela webcam na página
              dela. Até lá, os vídeos animam a sua foto.
            </p>
            {!canManage ? (
              <p className="text-xs text-stone-500">Só o navegador em que o avatar foi cadastrado vê o link.</p>
            ) : creator.twinConsentUrl && !expired ? (
              <a
                href={creator.twinConsentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block rounded-full bg-brand px-5 py-2.5 text-sm font-semibold text-white"
              >
                Confirmar na HeyGen
              </a>
            ) : (
              <ActionButton
                action={renewTwinConsentAction.bind(null, creator.id)}
                label="Pedir um link novo"
                variant="primary"
              />
            )}
            {refresh}
          </>
        );
      }
      case "ready":
        return (
          <p className="text-sm text-emerald-700">Pronto: os vídeos de produto usam o seu rosto e a sua voz.</p>
        );
      case "failed":
        return (
          <>
            <p className="text-sm text-red-700">{creator.twinError ?? "A HeyGen não conseguiu fazer o avatar."}</p>
            {canManage && (
              <ActionButton action={retryTwinAction.bind(null, creator.id)} label="Mandar o vídeo de novo" />
            )}
          </>
        );
      default:
        return (
          <>
            <p className="text-sm text-stone-600">
              Se você acabou de gravar, o vídeo está a caminho da HeyGen. Até lá, os vídeos animam a sua foto.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {refresh}
              {canManage && (
                <ActionButton action={retryTwinAction.bind(null, creator.id)} label="Fazer com o meu vídeo" />
              )}
            </div>
          </>
        );
    }
  })();
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">Avatar dos vídeos</h2>
      {body}
    </Card>
  );
}
