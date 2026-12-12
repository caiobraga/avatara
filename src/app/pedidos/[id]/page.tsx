import type { Metadata } from "next";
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
import { canManageCreator } from "@/app/criador/access";
import { ActionButton, CopyButton, LiveStatus } from "@/components/client";
import { OrderRecorder } from "@/components/OrderRecorder";
import { AiBadge, Card, StatusPill } from "@/components/ui";
import type { OrderStatus } from "@/db/schema";
import { ensureOrderPix, getOrder, type OrderView } from "@/lib/market";
import { firstName } from "@/lib/names";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";
import { myOrderIds } from "@/lib/visitor";

export const metadata: Metadata = { title: "Pedido", robots: { index: false } };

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
  const pixError = await ensureOrderPix(id).then(
    () => false,
    (err) => {
      console.error(JSON.stringify({ event: "pix.ensure_failed", orderId: id, error: String(err) }));
      return true;
    },
  );
  const [order, money, mine] = await Promise.all([
    getOrder(id),
    moneyFormatter(),
    myOrderIds().then((ids) => ids.includes(id)),
  ]);
  if (!order) notFound();
  // Quem cadastrou o avatar. Num demo (aberto a todos), só quem fez o pedido age nele.
  const owner = !order.creator.demo && (await canManageCreator(order.creator));
  // A mesma regra de approveOrderAction: quem fez o pedido ou o criador tentam de novo.
  const canRetry = order.status === "failed" && (mine || owner);
  // A mesma regra de POST /api/orders/[id]/recording.
  const canRecord = mine || owner;
  const s = order.script;
  // A cobrança é em reais (Pix): money.brl. Para quem é de fora, money.fmt mostra também o valor local.
  const first = firstName(order.creator.name);
  const words = s ? s.fala.split(/\s+/).length : 0;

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
                done ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : current ? "bg-white font-semibold ring-black/20" : "bg-white/50 text-stone-500 ring-black/5"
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
                <p className="mt-1 text-xs text-stone-500">
                  {words} palavras · cerca de {Math.round(words / 2.5)} s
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
          <StatePanel
            order={order}
            first={first}
            pixError={pixError}
            mine={mine}
            canRetry={canRetry}
            canRecord={canRecord}
            seconds={Math.max(5, Math.round(words / 2.5))}
          />
          <Card className="text-sm">
            <div className="flex justify-between">
              <span className="text-stone-500">Vídeo</span>
              <span className="font-semibold">{money.brl(order.amountCents)}</span>
            </div>
            <div className="mt-1 flex justify-between text-stone-500">
              <span>Para {first} (criador)</span>
              <span>{money.brl(order.creatorShareCents)}</span>
            </div>
            <div className="mt-1 flex justify-between text-stone-500">
              <span>Taxa Avatara</span>
              <span>{money.brl(order.platformFeeCents)}</span>
            </div>
            {money.converted && (
              <p className="mt-3 border-t border-black/5 pt-3 text-xs text-muted">
                Na sua moeda: {money.fmt(order.amountCents)} ({money.ratesLabel}). A cobrança é em reais.
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/**
 * O que fazer agora, por etapa. `mine`: o pedido foi feito neste navegador (só ele
 * paga e refaz o roteiro). `canRetry`: este navegador pode tentar de novo um vídeo que falhou.
 * `canRecord`: este navegador pode gravar o vídeo aprovado (quem fez o pedido ou o criador).
 * `seconds`: duração estimada da fala, para a gravação.
 */
function StatePanel({
  order,
  first,
  pixError,
  mine,
  canRetry,
  canRecord,
  seconds,
}: {
  order: OrderView;
  first: string;
  pixError: boolean;
  mine: boolean;
  canRetry: boolean;
  canRecord: boolean;
  seconds: number;
}) {
  switch (order.status) {
    case "awaiting_payment":
      return (
        <Card className="space-y-4">
          <h2 className="text-lg font-semibold">Pague por Pix</h2>
          {!order.creator.licenseActive ? (
            // ensureOrderPix não renova o Pix de um avatar pausado: ninguém faria este vídeo.
            <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
              Este avatar foi pausado pelo criador. Não pague este Pix.
            </p>
          ) : order.pixQrImage && order.pixBrCode && !pixError ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- QR Code em data URI da AbacatePay */}
              <img src={order.pixQrImage} alt="QR Code do Pix" className="mx-auto size-52 rounded-xl ring-1 ring-black/5" />
              <p className="break-all rounded-xl bg-stone-50 p-3 font-mono text-xs text-stone-600">{order.pixBrCode}</p>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={order.pixBrCode} label="Copiar Pix" />
                {mine && <ActionButton action={syncPaymentAction.bind(null, order.id)} label="Já paguei" />}
              </div>
              {mine && order.devMode !== false && (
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
              Não deu para gerar o Pix agora. Recarregue a página em alguns instantes.
            </p>
          )}
          {mine && order.creator.licenseActive && (
            <div className="border-t border-black/5 pt-3">
              <ActionButton action={regenerateScriptAction.bind(null, order.id)} label="Gerar outro roteiro" />
            </div>
          )}
        </Card>
      );
    case "awaiting_creator":
      return (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Pago! Agora {first} aprova</h2>
          <p className="text-sm text-stone-600">
            Nenhum vídeo sai sem o criador ver o roteiro. Se {first} recusar, o vídeo não é feito.
          </p>
          <Link href={`/criador?id=${order.creatorId}`} className="inline-block rounded-full bg-ink px-4 py-2 text-sm font-medium text-white">
            Demo: abrir o painel de {first} ↗
          </Link>
        </Card>
      );
    case "generating":
      return (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">Aprovado! Hora de gravar</h2>
          {canRecord ? (
            <OrderRecorder orderId={order.id} posterUrl={order.creator.imageUrl} first={first} seconds={seconds} />
          ) : (
            <p className="text-sm text-stone-500">Quem fez o pedido grava o vídeo nesta página.</p>
          )}
        </Card>
      );
    case "ready": {
      const url = order.videoUrl;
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
            <p className="text-sm text-stone-500">O vídeo não está disponível.</p>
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
          <p className="text-sm text-stone-600">
            A devolução do Pix ainda não é automática nesta demo; no Modo Teste nada foi cobrado de verdade. Escolha
            outro avatar na vitrine.
          </p>
        </Card>
      );
    case "failed":
      return (
        <Card className="space-y-3">
          <h2 className="text-lg font-semibold">O vídeo não saiu</h2>
          <p className="text-sm text-stone-600">{order.statusReason}</p>
          {canRetry ? (
            <ActionButton action={approveOrderAction.bind(null, order.id)} label="Tentar de novo" variant="primary" />
          ) : (
            <p className="text-sm text-stone-500">Quem fez o pedido pode tentar de novo.</p>
          )}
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
