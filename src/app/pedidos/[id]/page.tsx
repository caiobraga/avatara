import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  approveOrderAction,
  disconnectMercadoLivreAction,
  disconnectTikTokShopAction,
  importMercadoLivreProductsAction,
  importTikTokProductsAction,
  regenerateScriptAction,
  removeLiveProductAction,
  simulatePaymentAction,
  syncPaymentAction,
} from "@/app/actions";
import { canManageCreator } from "@/app/criador/access";
import { cancelOrderAction, editOrderAction, payByCardAction } from "@/app/pedidos/actions";
import { ActionButton, CopyButton, LiveStatus } from "@/components/client";
import { CancelOrderButton } from "@/components/orders/CancelOrderButton";
import { reorderHref } from "@/components/orders/filters";
import { OrderEditPanel, type EditProviderOption } from "@/components/orders/OrderEditPanel";
import { RenderFinisher } from "@/components/RenderFinisher";
import { LiveProductForm, LiveProductPhotoButton } from "@/components/LiveForms";
import { SpeechEditForm, VideoEditor } from "@/components/orders/VideoTools";
import { OrderRecorder } from "@/components/OrderRecorder";
import {
  bodyClass,
  buttonClass,
  ButtonLink,
  hintClass,
  labelCapsClass,
  Notice,
  PageHeader,
  PageShell,
  Panel,
  sectionTitleClass,
  Stepper,
  SummaryList,
  SummaryRow,
  type StepState,
} from "@/components/kit";
import { AiBadge, StatusPill } from "@/components/ui";
import type { OrderStatus } from "@/db/schema";
import { displayRemaining } from "@/lib/live";
import {
  appUrl,
  canEditSpeech,
  ensureOrderPix,
  getOrder,
  listLiveProducts,
  liveProductsOpen,
  orderStep,
  ROOM_PRODUCTS_MAX,
  type OrderView,
} from "@/lib/market";
import { broadcastPath, canRunLive } from "@/lib/live-access";
import { canManageOrder } from "@/lib/company";
import { canCancelOrder, canEditOrder,
  hasCreatorSource, orderProvider, switchableProviders } from "@/lib/order-edit";
import { checkoutPlan } from "@/lib/abacatepay";
import { PROVIDERS, providerMinuteCents, providerReady } from "@/lib/providers";
import { firstName } from "@/lib/names";
import { formatMinutes, speechSeconds } from "@/lib/pricing";
import { publicUrl } from "@/lib/media";
import { moneyFormatter, type MoneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";
import { getConnection, tiktokShopConfigured } from "@/lib/tiktok-shop";
import { getConnection as getMercadoLivreConnection, mercadoLivreConfigured } from "@/lib/mercado-livre";

export const metadata: Metadata = { title: "Pedido", robots: { index: false } };

export default function OrderPage({ params, searchParams }: PageProps<"/pedidos/[id]">) {
  return (
    <PageShell>
      <Suspense fallback={<OrderSkeleton />}>
        <OrderDetail params={params} searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

/** Formatos que a fal grava no servidor: nunca o gravador do navegador. */
const FAL_FORMATS = new Set<string>(["full_body", "own_video", "avatar_voice"]);

function OrderSkeleton() {
  return (
    <div className="space-y-8" aria-hidden>
      <div className="flex items-center gap-4">
        <div className="size-16 animate-pulse rounded-2xl bg-black/5" />
        <div className="h-10 w-72 max-w-full animate-pulse rounded-full bg-black/5" />
      </div>
      <div className="h-32 animate-pulse rounded-[28px] bg-black/5" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="h-[480px] animate-pulse rounded-[28px] bg-black/5" />
        <div className="h-[360px] animate-pulse rounded-[28px] bg-black/5" />
      </div>
    </div>
  );
}

const STEPS: { label: string; done: OrderStatus[]; current: OrderStatus[] }[] = [
  { label: "Roteiro", done: ["awaiting_payment", "awaiting_creator", "generating", "ready", "rejected", "failed"], current: ["blocked"] },
  { label: "Pagamento", done: ["awaiting_creator", "generating", "ready", "rejected", "failed"], current: ["awaiting_payment"] },
  { label: "Aprovação do criador", done: ["generating", "ready", "failed"], current: ["awaiting_creator", "rejected"] },
  { label: "Vídeo", done: ["ready"], current: ["generating", "failed"] },
];

/** O estado de cada etapa para o Stepper do kit. */
function stepStates(steps: typeof STEPS, status: OrderStatus): { label: string; state: StepState }[] {
  return steps.map((step) => ({
    label: step.label,
    state: step.done.includes(status) ? "done" : step.current.includes(status) ? "current" : "todo",
  }));
}

/** A live não tem roteiro nem gravação: paga, aprovada, no ar. */
const LIVE_STEPS: typeof STEPS = [
  { label: "Pagamento", done: ["awaiting_creator", "ready", "rejected"], current: ["awaiting_payment"] },
  { label: "Aprovação do criador", done: ["ready"], current: ["awaiting_creator", "rejected"] },
  { label: "Live", done: [], current: ["ready"] },
];

/** As etapas do pedido. No uso próprio não há aprovação: o criador já aprovou o que ele mesmo pediu. */
function orderSteps(order: Pick<OrderView, "kind" | "selfUse">): typeof STEPS {
  const steps = order.kind === "live" ? LIVE_STEPS : STEPS;
  return order.selfUse ? steps.filter((s) => s.label !== "Aprovação do criador") : steps;
}

/** O que a volta do TikTok Shop diz (?tiktok=...). */
const TIKTOK_MESSAGES: Record<string, { text: string; ok: boolean }> = {
  ok: { text: "Loja do TikTok Shop conectada: os produtos ativos entraram na live.", ok: true },
  "sem-loja": { text: "A conta conectada não tem uma loja autorizada no TikTok Shop.", ok: false },
  fechada: { text: "O criador já aprovou a live com os produtos dela: eles não mudam mais.", ok: false },
  recusado: { text: "A conexão com o TikTok Shop foi recusada na loja.", ok: false },
  "nao-configurado": {
    text: "A conexão com o TikTok Shop ainda não está configurada neste site. Digite os produtos abaixo por enquanto.",
    ok: false,
  },
  erro: { text: "Não deu para conectar o TikTok Shop agora. Tente de novo.", ok: false },
};

/** O que a volta do Mercado Livre diz (?ml=...). */
const ML_MESSAGES: Record<string, { text: string; ok: boolean }> = {
  ok: { text: "Loja do Mercado Livre conectada: os anúncios ativos entraram na live.", ok: true },
  "sem-produtos": {
    text: "Loja do Mercado Livre conectada, mas nenhum anúncio ativo entrou (a loja não tem, ou a live já tem 12 produtos).",
    ok: false,
  },
  fechada: { text: "O criador já aprovou a live com os produtos dela: eles não mudam mais.", ok: false },
  recusado: { text: "A conexão com o Mercado Livre foi recusada na loja.", ok: false },
  "nao-configurado": {
    text: "A conexão com o Mercado Livre ainda não está configurada neste site. Digite os produtos abaixo por enquanto.",
    ok: false,
  },
  erro: { text: "Não deu para conectar o Mercado Livre agora. Tente de novo.", ok: false },
};

/** O que a edição e o cancelamento dizem ao voltar (?aviso=...). */
const ORDER_NOTICES: Record<string, { text: string; ok: boolean }> = {
  cancelado: { text: "Pedido cancelado. Nada foi cobrado.", ok: true },
  "ja-pago": {
    text: "Este pedido já tinha sido pago, então não mudamos nada: o pedido segue como pago.",
    ok: true,
  },
  barrado: {
    text: "O produto editado foi barrado na revisão, e o pedido parou aqui. Nada foi cobrado.",
    ok: false,
  },
};

/** O que o cartão aceita para este valor (as parcelas seguem a regra da AbacatePay: no mínimo R$ 10,00 cada). */
function cardInstallmentsText(amountCents: number): string {
  const { methods, maxInstallments } = checkoutPlan(amountCents);
  const card = maxInstallments > 1 ? `Cartão de crédito em até ${maxInstallments}x sem juros` : "Cartão de crédito à vista";
  return methods.includes("BOLETO") ? `${card}, ou boleto.` : `${card}.`;
}

/** A frase do topo: o que acontece agora e quem age. */
function nextStep(order: OrderView, first: string, manage: boolean): string {
  const live = order.kind === "live";
  // Um Pix pago que não valeu (antigo, ou depois de encerrado): vamos devolver (lib/market.ts, paidNotApplied).
  if (order.statusReason?.startsWith("Recebemos") && ["awaiting_payment", "blocked", "cancelled"].includes(order.status)) {
    return order.statusReason;
  }
  switch (order.status) {
    case "blocked":
      return "A revisão barrou este produto. Nada foi cobrado: ajuste o produto e peça de novo.";
    case "awaiting_payment":
      if (!order.creator.licenseActive) {
        return `${first} pausou este avatar. Não pague este pedido${manage ? ": cancele o pedido ou escolha outro avatar" : ""}.`;
      }
      if (manage && order.format === "live_record") {
        return "Próximo passo: pague o pedido (Pix, cartão ou boleto). Depois, os minutos ficam prontos para gravar ao vivo em Vídeos.";
      }
      if (manage && order.selfUse) {
        return `Próximo passo: pague o pedido (Pix, cartão ou boleto). Depois, ${live ? "a live fica liberada" : "o vídeo começa"} na hora, sem aprovação.`;
      }
      return manage
        ? `Próximo passo: pague o pedido (Pix, cartão ou boleto). Depois, ${first} aprova ${live ? "a live" : "o roteiro"}.`
        : "Esperando o pagamento de quem fez o pedido.";
    case "awaiting_creator":
      if (order.selfUse) return `Pago. ${live ? "Liberando a live" : "Começando o vídeo"}: esta página atualiza sozinha.`;
      return order.statusReason && !order.creator.licenseActive
        ? order.statusReason
        : `Pago. Agora é com ${first}: ${live ? "nenhuma live vai ao ar" : "nenhum vídeo sai"} sem a aprovação. Esta página atualiza sozinha.`;
    case "generating":
      return order.renderJobId || order.renderSourceKey || FAL_FORMATS.has(order.format)
        ? "Aprovado. O vídeo está sendo feito; esta página atualiza sozinha."
        : "Aprovado. Deixe esta página aberta para gravar o vídeo.";
    case "ready":
      if (order.format === "live_record") return "Minutos prontos: grave ao vivo com o seu avatar em Vídeos.";
      return live
        ? "Live liberada: abra a transmissão quando quiser. Os minutos só contam com o avatar no ar."
        : "Pronto! Baixe o vídeo e poste com a legenda e o selo de IA.";
    case "rejected":
      return `${first} recusou este pedido. Escolha outro avatar ou peça de novo com outro produto.`;
    case "failed":
      return "O vídeo não saiu. Quem fez o pedido pode tentar de novo.";
    case "cancelled":
      return "Pedido cancelado antes do pagamento. Nada foi cobrado.";
  }
}

/** "49,90" para o campo de preço. */
const reaisField = (cents: number | null) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : "");

/** Os tipos de vídeo para a edição, com o preço por minuto de cada um. */
function editProviderOptions(order: OrderView, money: MoneyFormatter): EditProviderOption[] {
  // O atual sempre fica; os outros, só os que gravam agora (editOrder recusaria os demais).
  return switchableProviders(order.creator, order)
    .filter((p, i) => i === 0 || providerReady(order.creator, p))
    .map((p) => ({
    id: p,
    label: PROVIDERS[p].label,
    description: PROVIDERS[p].description,
    perMinute: money.brl(providerMinuteCents(p) + (order.selfUse ? 0 : order.creator.licenseMinuteCents)),
  }));
}

async function OrderDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/pedidos/[id]">["params"];
  searchParams: PageProps<"/pedidos/[id]">["searchParams"];
}) {
  await connection();
  const { id } = await params;
  const query = await searchParams;
  const tiktokParam = query.tiktok;
  const mlParam = query.ml;
  const noticeParam = query.aviso;
  const pixError = await ensureOrderPix(id).then(
    () => false,
    (err) => {
      console.error(JSON.stringify({ event: "pix.ensure_failed", orderId: id, error: String(err) }));
      return true;
    },
  );
  const [order, money] = await Promise.all([getOrder(id), moneyFormatter()]);
  if (!order) notFound();
  // Quem fez o pedido neste navegador, ou a empresa dona dele (de qualquer navegador dela).
  const manage = await canManageOrder(order);
  const mine = manage;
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
  const isLive = order.kind === "live";
  const tiktokNote = typeof tiktokParam === "string" ? TIKTOK_MESSAGES[tiktokParam] : undefined;
  const mlNote = typeof mlParam === "string" ? ML_MESSAGES[mlParam] : undefined;
  const orderNote = typeof noticeParam === "string" ? ORDER_NOTICES[noticeParam] : undefined;
  const provider = orderProvider(order);
  // O preço por minuto que o Pix cobra (minuto do provedor e licença, ou o piso de uma cobrança).
  // Com minutos grátis, o Pix não diz o preço do minuto: mostra o do provedor.
  const perMinuteCents =
    order.freeMinutes > 0 ? providerMinuteCents(provider) : Math.round(order.amountCents / Math.max(1, order.billedMinutes));
  const editing =
    manage && canEditOrder(order) && order.creator.licenseActive
      ? {
          action: editOrderAction.bind(null, order.id),
          initial: {
            productName: order.productName,
            productDetails: order.productDetails,
            productPrice: reaisField(order.productPriceCents),
            productUrl: order.productUrl ?? "",
            provider,
          },
          providers: editProviderOptions(order, money),
          fullBody: order.format === "full_body",
        }
      : null;

  return (
    <div className="space-y-6 sm:space-y-8">
      <LiveStatus
        orderId={order.id}
        status={order.status}
        step={orderStep({
          status: order.status,
          job: order.renderJobId,
          source: order.renderSourceKey,
          sceneJob: order.sceneJobId,
          scene: order.sceneImageUrl,
        })}
      />
      <PageHeader
        back={{ href: "/pedidos", label: "Meus pedidos" }}
        media={
          // eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa
          <img src={order.creator.imageUrl} alt="" className="size-14 rounded-2xl object-cover ring-1 ring-black/5 sm:size-16" />
        }
        eyebrow={`${isLive ? "Live" : "Vídeo"} com ${order.creator.name}`}
        title={order.productName}
        description={`${MARKETPLACE_LABEL[order.marketplace]} · ${PROVIDERS[provider].label}`}
        actions={<StatusPill status={order.status} kind={order.kind} minutes={order.format === "live_record"} />}
      />

      {orderNote && <Notice tone={orderNote.ok ? "success" : "warning"}>{orderNote.text}</Notice>}
      {tiktokNote && <Notice tone={tiktokNote.ok ? "success" : "warning"}>{tiktokNote.text}</Notice>}
      {mlNote && <Notice tone={mlNote.ok ? "success" : "warning"}>{mlNote.text}</Notice>}

      <Panel padding="md" className="space-y-5">
        {order.status !== "cancelled" && (
          <Stepper label="Etapas do pedido" steps={stepStates(orderSteps(order), order.status)} />
        )}
        <div className={`flex items-start gap-3 ${order.status !== "cancelled" ? "border-t border-black/5 pt-5" : ""}`}>
          <span className="bg-brand mt-0.5 shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold leading-5 text-white">Agora</span>
          <p className="text-pretty text-sm leading-relaxed text-stone-700 sm:text-base">{nextStep(order, first, manage)}</p>
        </div>
      </Panel>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        {isLive ? (
          <LiveSetup order={order} />
        ) : order.format === "live_record" ? (
          <Panel className="space-y-3">
            <h2 className={sectionTitleClass}>Gravar ao vivo com o meu avatar</h2>
            <p className={bodyClass}>
              {formatMinutes(order.billedMinutes)} para gravar ao vivo: você fala e o seu avatar fala junto, com a sua voz. Cada
              gravação vai para Vídeos, com o selo de IA.
            </p>
          </Panel>
        ) : (
          <Panel className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={sectionTitleClass}>Roteiro</h2>
              {s && (
                <span className="whitespace-nowrap rounded-full bg-black/5 px-2.5 py-0.5 text-xs font-medium text-stone-600">
                  Categoria: {s.categoria}
                </span>
              )}
            </div>
            {!s ? (
              <p className={bodyClass}>Sem roteiro.</p>
            ) : s.bloqueado ? (
              <Notice tone="danger" title="Não podemos fazer este vídeo.">
                {s.motivo_bloqueio}
              </Notice>
            ) : (
              <>
                <div className="rounded-3xl bg-background p-5 ring-1 ring-brand-2/10">
                  <p className="text-brand text-xs font-semibold uppercase tracking-[0.18em]">Gancho (0–3 s)</p>
                  <p className="mt-2 text-pretty text-lg font-bold leading-snug tracking-tight text-ink sm:text-xl">{s.gancho}</p>
                </div>
                {order.format === "avatar_voice" ? (
                  <div className="space-y-2">
                    <p className={labelCapsClass}>Fala do avatar</p>
                    <p className="text-pretty leading-relaxed text-ink">
                      O áudio da sua gravação ({order.sourceSeconds ?? "?"} s): o avatar fala com a sua voz, do jeito que você
                      falou.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className={labelCapsClass}>Fala do avatar</p>
                      <p className="text-xs text-muted tabular-nums">
                        {words} palavras · cerca de {speechSeconds(s.fala)} s
                      </p>
                    </div>
                    <p className="whitespace-pre-wrap text-pretty leading-relaxed text-ink">{s.fala}</p>
                  </div>
                )}
                <div className="space-y-2 rounded-3xl bg-white p-5 ring-1 ring-black/5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className={labelCapsClass}>Legenda do post</p>
                    <CopyButton text={`${s.legenda}\n\n${s.hashtags.map((h) => `#${h}`).join(" ")}`} label="Copiar legenda" />
                  </div>
                  <p className="text-pretty leading-relaxed text-ink">{s.legenda}</p>
                  <p className="text-sm font-medium text-brand-2">{s.hashtags.map((h) => `#${h}`).join(" ")}</p>
                </div>
                {s.alertas.length > 0 && (
                  <Notice tone="warning" title="O que a revisão ajustou">
                    <ul className="mt-1 list-disc space-y-0.5 pl-4">
                      {s.alertas.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </Notice>
                )}
              </>
            )}
          </Panel>
        )}

        <div className="space-y-6">
          <StatePanel
            order={order}
            money={money}
            first={first}
            pixError={pixError}
            mine={mine}
            manage={manage}
            canRetry={canRetry}
            canRecord={canRecord}
            seconds={order.sourceSeconds ?? (s ? speechSeconds(s.fala) : 5)}
            editing={editing}
          />
          <Panel as="aside">
            <h2 className={`mb-4 ${sectionTitleClass}`}>Valores</h2>
            <SummaryList>
              <SummaryRow label={PROVIDERS[provider].label} value={`${money.brl(perMinuteCents)}/min`} />
              {order.freeMinutes > 0 && (
                <SummaryRow label={`Grátis do mês (${formatMinutes(order.freeMinutes)})`} value={money.brl(0)} />
              )}
              <SummaryRow
                label="Minutos de plataforma"
                value={money.brl(order.platformFeeCents)}
              />
              {!order.selfUse && <SummaryRow label={`Licença de imagem para ${first}`} value={money.brl(order.creatorShareCents)} />}
              <div className="mt-1 border-t border-black/5 pt-3">
                <SummaryRow
                  strong
                  label={`${isLive ? "Live" : "Vídeo"} · ${formatMinutes(order.billedMinutes)}`}
                  value={money.brl(order.amountCents)}
                />
              </div>
            </SummaryList>
            {order.selfUse && (
              <p className={`mt-3 ${hintClass}`}>
                Uso próprio: só o minuto de plataforma, sem licença.
                {order.freeMinutes > 0 &&
                  (order.freeMinutes >= order.billedMinutes
                    ? ` ${formatMinutes(order.freeMinutes)} dos seus grátis do mês: nada a pagar.`
                    : ` ${formatMinutes(order.freeMinutes)} saiu dos seus grátis do mês; você paga o resto.`)}
              </p>
            )}
            {money.converted && (
              <p className={`mt-3 ${hintClass}`}>
                Na sua moeda: <span className="tabular-nums">{money.fmt(order.amountCents)}</span> ({money.ratesLabel}). A
                cobrança é em reais.
              </p>
            )}
          </Panel>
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
  money,
  first,
  pixError,
  mine,
  manage,
  canRetry,
  canRecord,
  seconds,
  editing,
}: {
  order: OrderView;
  /** O Pix é em reais: o valor do topo do cartão sai em money.brl. */
  money: MoneyFormatter;
  first: string;
  pixError: boolean;
  mine: boolean;
  /** Este navegador fez o pedido, ou o pedido é da empresa dele: edita e cancela. */
  manage: boolean;
  canRetry: boolean;
  canRecord: boolean;
  seconds: number;
  /** A edição antes do pagamento (só vídeo, avatar ativo, quem pode mexer); null sem ela. */
  editing: React.ComponentProps<typeof OrderEditPanel> | null;
}) {
  const reorder = manage && order.kind === "video" && (
    <ButtonLink href={reorderHref(order)} variant="secondary" size="sm">
      Pedir de novo
    </ButtonLink>
  );
  const title = (text: string, aside?: React.ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className={sectionTitleClass}>{text}</h2>
      {aside}
    </div>
  );
  switch (order.status) {
    case "awaiting_payment":
      return (
        <Panel className="space-y-5">
          {title("Pagamento", <span className="text-lg font-black tracking-tight text-ink tabular-nums">{money.brl(order.amountCents)}</span>)}
          {!order.creator.licenseActive ? (
            // ensureOrderPix não renova o Pix de um avatar pausado: ninguém faria este vídeo.
            <Notice tone="warning">Este avatar foi pausado pelo criador. Não pague este Pix.</Notice>
          ) : order.pixQrImage && order.pixBrCode && !pixError ? (
            <>
              <div className="grid place-items-center rounded-3xl bg-white p-4 ring-1 ring-black/5">
                {/* eslint-disable-next-line @next/next/no-img-element -- QR Code em data URI da AbacatePay */}
                <img src={order.pixQrImage} alt="QR Code do Pix" className="size-52" />
              </div>
              <div className="space-y-2">
                <p className={labelCapsClass}>Pix copia e cola</p>
                <p className="max-h-24 overflow-y-auto break-all rounded-2xl bg-black/[0.03] p-3 font-mono text-xs leading-relaxed text-stone-600 ring-1 ring-black/5">
                  {order.pixBrCode}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton text={order.pixBrCode} label="Copiar Pix" />
                {mine && <ActionButton action={syncPaymentAction.bind(null, order.id)} label="Já paguei" />}
              </div>
              {mine && order.devMode !== false && (
                <Notice tone="warning" title="Modo Teste: nenhum dinheiro de verdade.">
                  <div className="mt-2">
                    <ActionButton action={simulatePaymentAction.bind(null, order.id)} label="Simular pagamento" variant="primary" />
                  </div>
                </Notice>
              )}
            </>
          ) : (
            <Notice tone="warning">Não deu para gerar o Pix agora. Recarregue a página em alguns instantes.</Notice>
          )}
          {mine && order.creator.licenseActive && order.amountCents >= 100 && (
            <div className="space-y-3 border-t border-black/5 pt-4">
              <div className="space-y-1">
                <p className={labelCapsClass}>Cartão ou boleto</p>
                <p className={bodyClass}>
                  {cardInstallmentsText(order.amountCents)} Você paga na página segura da AbacatePay e volta para cá.
                </p>
              </div>
              <ActionButton action={payByCardAction.bind(null, order.id)} label="Pagar com cartão ou boleto" variant="primary" />
              {order.devMode !== false && (
                <p className={hintClass}>
                  Modo Teste: use o cartão 4242 4242 4242 4242, qualquer validade futura e qualquer CVV, ou o botão
                  &quot;Simular Pagamento&quot; da página.
                </p>
              )}
            </div>
          )}
          {mine && order.creator.licenseActive && order.kind === "video" && !hasCreatorSource(order) && (
            <div className="border-t border-black/5 pt-4">
              <ActionButton action={regenerateScriptAction.bind(null, order.id)} label="Gerar outro roteiro" />
            </div>
          )}
          {manage && canCancelOrder(order) && (
            <div className="space-y-3 border-t border-black/5 pt-4">
              <p className={bodyClass}>Mudou de ideia? Antes de pagar, você ainda pode mudar ou cancelar.</p>
              {editing && <OrderEditPanel {...editing} />}
              <div>
                <CancelOrderButton action={cancelOrderAction.bind(null, order.id)} />
              </div>
            </div>
          )}
        </Panel>
      );
    case "awaiting_creator":
      return (
        <Panel className="space-y-4">
          {title(`Pago! Agora ${first} aprova`)}
          <p className={bodyClass}>
            {order.kind === "live"
              ? `Nenhuma live vai ao ar sem ${first} aprovar. Enquanto isso, prepare os produtos da live.`
              : order.format === "full_body"
                ? `Nenhum vídeo sai sem ${first} aprovar o roteiro e a foto com o produto na mão. Se ${first} recusar, o vídeo não é feito.`
                : `Nenhum vídeo sai sem o criador ver o roteiro. Se ${first} recusar, o vídeo não é feito.`}
          </p>
          {order.format === "full_body" &&
            (order.sceneImageUrl ? (
              <div className="flex items-center gap-4 rounded-3xl bg-white p-3 ring-1 ring-black/5">
                {/* eslint-disable-next-line @next/next/no-img-element -- cena no R2 */}
                <img src={order.sceneImageUrl} alt="" className="aspect-[9/16] w-20 shrink-0 rounded-2xl object-cover" />
                <p className={bodyClass}>A foto com o seu produto está pronta e espera {first}.</p>
              </div>
            ) : (
              <p className={hintClass}>
                {order.sceneJobId
                  ? `Montando a foto de ${first} com o seu produto…`
                  : (order.statusReason ?? `${first} vai pedir a foto com o seu produto.`)}
              </p>
            ))}
          <ButtonLink href={`/criador?id=${order.creatorId}`} variant="primary" size="sm">
            Demo: abrir o painel de {first} <span aria-hidden>↗</span>
          </ButtonLink>
        </Panel>
      );
    case "generating":
      // A Anam já renderizou: falta pôr o selo no arquivo, nesta página.
      if (order.renderSourceKey) {
        return (
          <Panel className="space-y-4">
            {title(`O vídeo de ${first} chegou`)}
            {canRecord ? (
              <RenderFinisher orderId={order.id} posterUrl={order.creator.imageUrl} />
            ) : (
              <p className="text-sm text-muted">
                Quem fez o pedido põe o selo “Avatar de IA · #publi” no vídeo, e ele aparece aqui logo depois.
              </p>
            )}
          </Panel>
        );
      }
      // A Anam está renderizando: a página consulta o status (LiveStatus) até o vídeo chegar.
      if (order.renderJobId) {
        return (
          <Panel className="space-y-4">
            {title(`Aprovado! ${first} está gravando`)}
            <div className="flex items-start gap-3 rounded-3xl bg-white p-4 ring-1 ring-black/5">
              <span className="mt-1.5 size-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" aria-hidden />
              <p className={bodyClass}>
                O vídeo está sendo gravado em alta qualidade. Leva uns minutos; esta página atualiza sozinha.
              </p>
            </div>
          </Panel>
        );
      }
      // Na fal (corpo inteiro, vídeo próprio, com o meu avatar) o navegador não grava: o trabalho está começando.
      if (FAL_FORMATS.has(order.format)) {
        return (
          <Panel className="space-y-4">
            {title("Aprovado! Começando o vídeo")}
            <p className={bodyClass}>Estamos mandando o vídeo para gravar. Leva uns minutos; esta página atualiza sozinha.</p>
          </Panel>
        );
      }
      return (
        <Panel className="space-y-4">
          {title("Aprovado! Hora de gravar")}
          {canRecord ? (
            <OrderRecorder orderId={order.id} posterUrl={order.creator.imageUrl} first={first} seconds={seconds} />
          ) : (
            <p className={bodyClass}>Quem fez o pedido grava o vídeo nesta página.</p>
          )}
        </Panel>
      );
    case "ready": {
      if (order.kind === "live") return <LiveReady order={order} first={first} />;
      if (order.format === "live_record") {
        const left = displayRemaining(order, new Date());
        return (
          <Panel className="space-y-4">
            {title(left > 0 ? "Minutos prontos" : "Minutos usados")}
            <p className={bodyClass}>
              {left > 0
                ? `Restam ${Math.floor(left / 60)} min ${String(left % 60).padStart(2, "0")} s para gravar ao vivo com o seu avatar.`
                : "Os minutos deste pacote acabaram. As gravações estão em Vídeos."}
            </p>
            <Link
              href={left > 0 ? `/criador/estudio?id=${encodeURIComponent(order.creatorId)}&modo=avatar` : `/criador/videos?id=${encodeURIComponent(order.creatorId)}`}
              className={buttonClass("primary", "sm")}
            >
              {left > 0 ? "Gravar ao vivo agora" : "Ver os vídeos"}
            </Link>
          </Panel>
        );
      }
      const url = order.videoUrl;
      return (
        <Panel className="space-y-4">
          {title("Vídeo pronto", <AiBadge />)}
          {url ? (
            <>
              <video
                src={url}
                poster={order.thumbnailUrl ?? undefined}
                controls
                playsInline
                className="mx-auto aspect-[9/16] w-full max-w-[300px] rounded-3xl bg-black shadow-[0_20px_50px_-25px_rgba(12,13,20,0.6)]"
              />
              <a href={url} download className={buttonClass("brand", "md", "w-full")}>
                Baixar vídeo (9:16)
              </a>
            </>
          ) : (
            <p className={bodyClass}>O vídeo não está disponível.</p>
          )}
          <p className={hintClass}>Ao postar, use a legenda com o selo de IA e #publi.</p>
          {manage && url && (
            <ToolSection title="Editar este vídeo" hint="Cortar o começo e o fim, legenda e música. Grátis.">
              <VideoEditor src={`/api/orders/${order.id}/video`} captionText={order.script?.fala ?? ""} />
            </ToolSection>
          )}
          {manage && canEditSpeech(order) && (
            <ToolSection title="Mudar a fala" hint="O mesmo avatar grava de novo com o seu texto. Paga só os minutos novos.">
              <SpeechEditForm
                orderId={order.id}
                fala={order.script?.fala ?? ""}
                perMinuteCents={providerMinuteCents(orderProvider(order))}
              />
            </ToolSection>
          )}
          {reorder && <div className="border-t border-black/5 pt-4">{reorder}</div>}
        </Panel>
      );
    }
    case "rejected":
      return (
        <Panel className="space-y-3">
          {title(`${first} recusou`)}
          <p className={bodyClass}>
            <span className="font-semibold text-ink">Motivo:</span> {order.statusReason}
          </p>
          <p className={bodyClass}>
            A devolução do Pix ainda não é automática nesta demo; no Modo Teste nada foi cobrado de verdade. Escolha
            outro avatar na vitrine.
          </p>
          {reorder && <div className="pt-1">{reorder}</div>}
        </Panel>
      );
    case "failed":
      return (
        <Panel className="space-y-4">
          {title("O vídeo não saiu")}
          <p className={bodyClass}>{order.statusReason}</p>
          <div className="flex flex-wrap items-center gap-2">
            {canRetry ? (
              <ActionButton action={approveOrderAction.bind(null, order.id)} label="Tentar de novo" variant="primary" />
            ) : (
              <p className={hintClass}>Quem fez o pedido pode tentar de novo.</p>
            )}
            {reorder}
          </div>
        </Panel>
      );
    case "blocked":
      return (
        <Panel className="space-y-4">
          {title("Pedido barrado na revisão")}
          <p className={bodyClass}>
            {order.statusReason?.startsWith("Recebemos") ? order.statusReason : "Nada foi cobrado."} Ajuste o produto
            ou escolha outro avatar.
          </p>
          <ButtonLink
            href={
              manage && order.kind === "video"
                ? reorderHref(order)
                : `/avatares/${order.creatorId}${order.kind === "live" ? "?pedir=live" : ""}`
            }
            variant="secondary"
            size="sm"
          >
            {manage && order.kind === "video" ? "Ajustar e pedir de novo" : "Voltar ao avatar"}
          </ButtonLink>
        </Panel>
      );
    case "cancelled":
      return (
        <Panel className="space-y-4">
          {title("Pedido cancelado")}
          <p className={bodyClass}>
            {order.statusReason?.startsWith("Recebemos")
              ? order.statusReason
              : `Cancelado antes do pagamento: nada foi cobrado, e ${first} não recebe este pedido. Não pague o Pix nem o checkout antigos.`}
          </p>
          <div className="flex flex-wrap gap-2">
            {reorder}
            <ButtonLink href="/pedidos" variant="secondary" size="sm">
              Meus pedidos
            </ButtonLink>
          </div>
        </Panel>
      );
  }
}

/** Live liberada: o tempo que resta e os links para pôr no ar. */
async function LiveReady({ order, first }: { order: OrderView; first: string }) {
  const left = displayRemaining(order, new Date());
  const canRun = await canRunLive(order);
  const path = canRun ? broadcastPath(order.id) : null;
  const leftMinutes = Math.ceil(left / 60);
  const pct = Math.max(0, Math.min(100, Math.round((leftMinutes / Math.max(1, order.billedMinutes)) * 100)));
  return (
    <Panel className="space-y-4">
      <h2 className={sectionTitleClass}>{left > 0 ? `Live liberada com ${first}` : "Os minutos acabaram"}</h2>
      <div className="space-y-2">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-3xl font-black tracking-tight text-ink tabular-nums">{formatMinutes(leftMinutes)}</p>
          <p className="text-sm text-muted tabular-nums">de {formatMinutes(order.billedMinutes)}</p>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-black/5" aria-hidden>
          <div className="bg-brand h-full rounded-full" style={{ width: `${pct}%` }} />
        </div>
        <p className={hintClass}>Os minutos só contam com o avatar no ar.</p>
      </div>
      {canRun && left > 0 && (
        <>
          <Link
            href={`/live/${order.id}`}
            className="flex h-11 items-center justify-center gap-2 rounded-full bg-rose-600 px-5 text-sm font-semibold text-white shadow-[0_8px_24px_-10px_rgba(225,29,72,0.7)] transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
          >
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-white" /> Abrir a transmissão
          </Link>
          {path && (
            <div className="space-y-3 rounded-3xl bg-white p-4 ring-1 ring-black/5">
              <p className={hintClass}>
                Para o OBS (fonte de navegador, 1080×1920), use este link. Quem tem o link põe a
                live no ar: não compartilhe.
              </p>
              <CopyButton text={`${appUrl()}${path}`} label="Copiar link de transmissão" />
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

/** Uma ferramenta do vídeo pronto, fechada até a pessoa abrir. */
function ToolSection({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-3xl bg-white ring-1 ring-black/5 open:pb-1">
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 rounded-3xl px-4 py-3.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 sm:px-5 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="block text-sm font-semibold text-ink">{title}</span>
          <span className="block text-xs text-muted">{hint}</span>
        </span>
        <span aria-hidden className="text-lg leading-none text-muted transition group-open:rotate-45">
          +
        </span>
      </summary>
      <div className="px-4 pb-4 sm:px-5">{children}</div>
    </details>
  );
}

/** A foto do produto da live, ou o emoji quando não tem foto. */
function ProductThumb({ emoji, imageKey }: { emoji: string; imageKey: string | null }) {
  const src = imageKey ? publicUrl(imageKey) : null;
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- foto no R2, servida pela URL pública
    <img src={src} alt="" className="size-9 rounded-xl object-cover ring-1 ring-black/5" />
  ) : (
    <span aria-hidden className="grid size-9 place-items-center rounded-xl bg-black/[0.03] text-lg">
      {emoji}
    </span>
  );
}

/** A vitrine da live: as lojas conectadas (TikTok Shop, Mercado Livre) e os produtos digitados. */
async function LiveSetup({ order }: { order: OrderView }) {
  const canRun = await canRunLive(order);
  const [items, conn, mlConn, money] = await Promise.all([
    listLiveProducts(order.id),
    canRun ? getConnection(order.id) : Promise.resolve(null),
    canRun ? getMercadoLivreConnection(order.id) : Promise.resolve(null),
    moneyFormatter(),
  ]);
  const configured = tiktokShopConfigured();
  const mlConfigured = mercadoLivreConfigured();
  const open = liveProductsOpen(order);
  return (
    <Panel className="space-y-5">
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionTitleClass}>Produtos da live</h2>
          <span className="whitespace-nowrap text-xs text-muted tabular-nums">
            {items.length} de {ROOM_PRODUCTS_MAX}
          </span>
        </div>
        <p className={bodyClass}>{order.productDetails}</p>
        {!open && order.status === "ready" && (
          <p className={hintClass}>O criador aprovou a live com estes produtos: eles não mudam mais.</p>
        )}
        {open && !order.selfUse && (
          <p className={hintClass}>O criador aprova a live vendo estes produtos. Depois disso, eles não mudam.</p>
        )}
      </div>

      {canRun && open && (
        <div className="space-y-3 rounded-3xl bg-white p-4 ring-1 ring-black/5 sm:p-5">
          <p className="font-semibold text-ink">TikTok Shop</p>
          {conn ? (
            <>
              <p className={bodyClass}>
                Conectado: <b className="text-ink">{conn.shopName ?? conn.sellerName}</b>
                {conn.region ? ` · ${conn.region}` : ""}. Só lemos os produtos ativos; nada muda na loja.
              </p>
              <div className="flex flex-wrap gap-2">
                <ActionButton action={importTikTokProductsAction.bind(null, order.id)} label="Trazer os produtos de novo" />
                <ActionButton
                  action={disconnectTikTokShopAction.bind(null, order.id)}
                  label="Desconectar"
                  variant="danger"
                  confirm={{ title: "Desconectar a loja?", message: "Os produtos dela saem desta live.", confirmLabel: "Desconectar", tone: "danger" }}
                />
              </div>
            </>
          ) : configured ? (
            <>
              <p className={bodyClass}>
                Conecte a sua loja para trazer os produtos ativos para a live. Você autoriza no TikTok Shop e volta para cá.
              </p>
              {/* Link comum (GET): a rota guarda o state e manda para o TikTok. */}
              <a href={`/api/tiktok-shop/connect?order=${order.id}`} className={buttonClass("primary", "sm")}>
                Conectar o TikTok Shop
              </a>
            </>
          ) : (
            <p className={bodyClass}>
              A conexão com o TikTok Shop ainda não está configurada neste site. Digite os produtos abaixo por enquanto.
            </p>
          )}
        </div>
      )}

      {canRun && open && (mlConn || mlConfigured) && (
        <div className="space-y-3 rounded-3xl bg-white p-4 ring-1 ring-black/5 sm:p-5">
          <p className="font-semibold text-ink">Mercado Livre</p>
          {mlConn ? (
            <>
              <p className={bodyClass}>
                Conectado: <b className="text-ink">{mlConn.nickname}</b>
                {mlConn.siteId ? ` · ${mlConn.siteId}` : ""}. Só lemos os anúncios ativos; nada muda na loja.
              </p>
              <div className="flex flex-wrap gap-2">
                <ActionButton action={importMercadoLivreProductsAction.bind(null, order.id)} label="Trazer os produtos de novo" />
                <ActionButton
                  action={disconnectMercadoLivreAction.bind(null, order.id)}
                  label="Desconectar"
                  variant="danger"
                  confirm={{ title: "Desconectar a loja?", message: "Os produtos dela saem desta live.", confirmLabel: "Desconectar", tone: "danger" }}
                />
              </div>
            </>
          ) : (
            <>
              <p className={bodyClass}>
                Conecte a sua loja para trazer os anúncios ativos para a live. Você autoriza no Mercado Livre e volta para cá.
              </p>
              {/* Link comum (GET): a rota guarda o state e manda para o Mercado Livre. */}
              <a href={`/api/mercado-livre/connect?order=${order.id}`} className={buttonClass("primary", "sm")}>
                Conectar o Mercado Livre
              </a>
            </>
          )}
        </div>
      )}

      {items.length === 0 ? (
        <p className="rounded-3xl border border-dashed border-black/10 px-4 py-6 text-center text-sm text-muted">
          Nenhum produto ainda. Sem produtos, o avatar usa a vitrine dele.
        </p>
      ) : (
        <ul className="divide-y divide-black/5 rounded-3xl bg-white ring-1 ring-black/5">
          {items.map((p) => (
            <li key={p.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-sm">
              <ProductThumb emoji={p.emoji} imageKey={p.imageKey} />
              <span className="min-w-0">
                <span className="block truncate font-medium text-ink">{p.name}</span>
                <span className="block text-xs text-muted">{MARKETPLACE_LABEL[p.marketplace]}</span>
              </span>
              <span className="whitespace-nowrap text-right font-semibold text-ink tabular-nums">
                {p.priceCents ? money.fmt(p.priceCents) : <span className="font-normal text-muted">Preço no anúncio</span>}
              </span>
              {canRun && open && (
                <div className="col-span-3 flex flex-wrap items-center gap-2 pl-12">
                  <LiveProductPhotoButton orderId={order.id} productId={p.id} hasPhoto={Boolean(p.imageKey)} />
                  <ActionButton
                    action={removeLiveProductAction.bind(null, order.id, p.id)}
                    label="Remover"
                    variant="danger"
                    confirm={{ title: `Tirar “${p.name}” da live?`, confirmLabel: "Tirar", tone: "danger" }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canRun && open && items.length < ROOM_PRODUCTS_MAX && (
        <details className="group rounded-3xl bg-white ring-1 ring-black/5 open:pb-1">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-3xl px-4 py-3.5 text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 sm:px-5 [&::-webkit-details-marker]:hidden">
            Digitar um produto
            <span aria-hidden className="text-lg leading-none text-muted transition group-open:rotate-45">
              +
            </span>
          </summary>
          <div className="px-4 pb-4 sm:px-5">
            <LiveProductForm orderId={order.id} />
          </div>
        </details>
      )}
    </Panel>
  );
}
