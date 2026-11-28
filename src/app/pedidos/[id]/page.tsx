import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  approveOrderAction,
  regenerateScriptAction,
  simulatePaymentAction,
  syncPaymentAction,
} from "@/app/actions";
import { ActionButton, CopyButton, LiveStatus } from "@/components/client";
import { AiBadge, Card, StatusPill } from "@/components/ui";
import type { OrderStatus } from "@/db/schema";
import { heygenConfigured } from "@/lib/heygen";
import { ensureOrderPix, getOrder, playableVideoUrl, type OrderView } from "@/lib/market";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script";

export default function OrderPage({ params }: PageProps<"/pedidos/[id]">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense fallback={<div className="h-[600px] animate-pulse rounded-3xl bg-stone-200/60" />}>
        <OrderDetail params={params} />
      </Suspense>
    </main>
  );
}

const STEPS: { label: string; done: OrderStatus[]; current: OrderStatus[] }[] = [
  { label: "Roteiro", done: ["awaiting_payment", "awaiting_creator", "generating", "ready", "rejected", "failed"], current: ["blocked"] },
  { label: "Pagamento", done: ["awaiting_creator", "generating", "ready", "rejected", "failed"], current: ["awaiting_payment"] },
  { label: "Aprovação do criador", done: ["generating", "ready", "failed"], current: ["awaiting_creator", "rejected"] },
  { label: "Vídeo", done: ["ready"], current: ["generating", "failed"] },
];

async function OrderDetail({ params }: { params: PageProps<"/pedidos/[id]">["params"] }) {
  await connection();
  const { id } = await params;
  let pixError = false;
  await ensureOrderPix(id).catch(() => {
    pixError = true;
  });
  const [order, money] = await Promise.all([getOrder(id), moneyFormatter()]);
  if (!order) notFound();
  const s = order.script;
  // A cobrança é em reais (Pix). Para quem é de fora, mostramos também o valor local.
  const formatBRL = money.brl;
  const first = order.creator.name.split(" ")[0];

  return (
    <div className="space-y-6">
      <LiveStatus orderId={order.id} status={order.status} />
      <div className="flex flex-wrap items-center gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
        <img src={order.creator.imageUrl} alt="" className="size-14 rounded-2xl object-cover ring-1 ring-black/5" />
        <div className="mr-auto">
          <p className="text-sm text-stone-500">
            Pedido para {order.creator.name} · {MARKETPLACE_LABEL[order.marketplace]}
          </p>
          <h1 className="text-2xl font-semibold tracking-tight">{order.productName}</h1>
        </div>
        <StatusPill status={order.status} />
      </div>

      <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEPS.map((step, i) => {
          const done = step.done.includes(order.status);
          const current = step.current.includes(order.status);
          return (
            <li
              key={step.label}
              className={`rounded-2xl px-3 py-2 text-sm ring-1 ${
                done ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : current ? "bg-white font-semibold ring-black/20" : "bg-white/50 text-stone-400 ring-black/5"
              }`}
            >
              {done ? "✓" : `${i + 1}.`} {step.label}
            </li>
          );
        })}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Roteiro</h2>
            {s && <span className="text-xs text-stone-500">categoria: {s.categoria}</span>}
          </div>
          {!s ? (
            <p className="text-stone-500">Sem roteiro.</p>
          ) : s.bloqueado ? (
            <p className="rounded-2xl bg-red-50 p-4 text-red-800">
              <b>Não podemos fazer este vídeo.</b> {s.motivo_bloqueio}
            </p>
          ) : (
            <>
              <div className="rounded-2xl bg-gradient-to-br from-[#eef2ff] to-[#fdf2f8] p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-brand-2">Gancho (0–3 s)</p>
                <p className="mt-1 text-lg font-semibold">{s.gancho}</p>
              </div>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">Fala do avatar</p>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed">{s.fala}</p>
                <p className="mt-1 text-xs text-stone-400">
                  {s.fala.split(/\s+/).length} palavras · cerca de {Math.round(s.fala.split(/\s+/).length / 2.5)} s
                </p>
              </div>
              <div className="rounded-2xl bg-stone-50 p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">Legenda do post</p>
                  <CopyButton text={`${s.legenda}\n\n${s.hashtags.map((h) => `#${h}`).join(" ")}`} label="Copiar legenda" />
                </div>
                <p className="mt-2">{s.legenda}</p>
                <p className="mt-1 text-sm text-brand-2">{s.hashtags.map((h) => `#${h}`).join(" ")}</p>
              </div>
              {s.alertas.length > 0 && (
                <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
                  <p className="font-semibold">O que a revisão ajustou</p>
                  <ul className="mt-1 list-disc pl-4">
                    {s.alertas.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </Card>

        <div className="space-y-4">
          <StatePanel order={order} first={first} pixError={pixError} />
          <Card className="text-sm">
            <div className="flex justify-between">
              <span className="text-stone-500">Vídeo</span>
              <span className="font-semibold">{formatBRL(order.amountCents)}</span>
            </div>
            <div className="mt-1 flex justify-between text-stone-500">
              <span>Para {first} (criador)</span>
              <span>{formatBRL(order.creatorShareCents)}</span>
            </div>
            <div className="mt-1 flex justify-between text-stone-500">
              <span>Taxa Avatara</span>
              <span>{formatBRL(order.platformFeeCents)}</span>
            </div>
            {money.converted && (
              <p className="mt-3 border-t border-black/5 pt-3 text-xs text-muted">
                Na sua moeda: {money.fmt(order.amountCents)} (câmbio do dia, {money.ratesSource}). A cobrança é em reais.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

async function StatePanel({ order, first, pixError }: { order: OrderView; first: string; pixError: boolean }) {
  switch (order.status) {
    case "awaiting_payment":
      return (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Pague por Pix</h2>
          {order.pixQrImage && order.pixBrCode && !pixError ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- QR Code em data URI da AbacatePay */}
              <img src={order.pixQrImage} alt="QR Code do Pix" className="mx-auto size-52 rounded-xl ring-1 ring-black/5" />
              <p className="break-all rounded-xl bg-stone-50 p-3 font-mono text-xs text-stone-600">{order.pixBrCode}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={order.pixBrCode} label="Copiar Pix" />
                <ActionButton action={syncPaymentAction.bind(null, order.id)} label="Já paguei" />
              </div>
              {order.devMode !== false && (
                <div className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
                  <p>Modo Teste: nenhum dinheiro de verdade.</p>
                  <div className="mt-2">
                    <ActionButton action={simulatePaymentAction.bind(null, order.id)} label="Simular pagamento" variant="primary" />
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
              Não deu para gerar o Pix agora (confira a ABACATEPAY_API_KEY). Recarregue a página para tentar de novo.
            </p>
          )}
          <div className="border-t border-black/5 pt-3">
            <ActionButton action={regenerateScriptAction.bind(null, order.id)} label="Gerar outro roteiro" />
          </div>
        </Card>
      );
    case "awaiting_creator":
      return (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Pago! Agora {first} aprova</h2>
          <p className="text-sm text-stone-600">
            Nenhum vídeo sai sem o criador ver o roteiro. Se {first} recusar, o pagamento volta para você.
          </p>
          <Link href={`/criador?id=${order.creatorId}`} className="inline-block rounded-full bg-ink px-4 py-2 text-sm font-medium text-white">
            Demo: abrir o painel de {first} ↗
          </Link>
        </Card>
      );
    case "generating":
      return (
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">Gerando o vídeo…</h2>
          <p className="text-sm text-stone-600">
            {first} aprovou. O avatar está gravando na HeyGen; leva de 1 a 5 minutos. Esta página atualiza sozinha.
          </p>
          <div className="h-2 overflow-hidden rounded-full bg-stone-100">
            <div className="h-full w-1/3 animate-pulse rounded-full bg-brand" />
          </div>
        </Card>
      );
    case "ready": {
      const url = await playableVideoUrl(order);
      return (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Vídeo pronto</h2>
            <AiBadge />
          </div>
          {url ? (
            <>
              <video src={url} poster={order.thumbnailUrl ?? undefined} controls playsInline className="mx-auto aspect-[9/16] w-full max-w-[300px] rounded-2xl bg-black" />
              <a href={url} download className="block rounded-full bg-ink px-4 py-2 text-center text-sm font-medium text-white">
                Baixar vídeo (9:16)
              </a>
            </>
          ) : (
            <p className="text-sm text-stone-500">O link do vídeo expirou. Recarregue a página.</p>
          )}
          <p className="text-xs text-stone-500">Ao postar, use a legenda com o selo de IA e #publi.</p>
        </Card>
      );
    }
    case "rejected":
      return (
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">{first} recusou</h2>
          <p className="text-sm text-stone-600">Motivo: {order.statusReason}</p>
          <p className="text-sm text-stone-600">O pagamento é devolvido (no Modo Teste, a devolução é simulada). Escolha outro avatar na vitrine.</p>
        </Card>
      );
    case "failed":
      return (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">O vídeo não saiu</h2>
          <p className="text-sm text-stone-600">{order.statusReason}</p>
          {!heygenConfigured() && <p className="text-xs text-stone-500">Falta configurar a HEYGEN_API_KEY.</p>}
          <ActionButton action={approveOrderAction.bind(null, order.id)} label="Tentar de novo" variant="primary" />
        </Card>
      );
    case "blocked":
      return (
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">Pedido barrado na revisão</h2>
          <p className="text-sm text-stone-600">Nada foi cobrado. Ajuste o produto ou escolha outro avatar.</p>
          <Link href={`/avatares/${order.creatorId}`} className="inline-block rounded-full bg-white px-4 py-2 text-sm ring-1 ring-black/10">
            Voltar ao avatar
          </Link>
        </Card>
      );
  }
}
