/**
 * Os pedidos na área do criador: o cartão de aprovação (roteiro, produtos da
 * live, foto do corpo inteiro, aprovar e recusar com motivo) e a linha de um
 * pedido nas listas. Componentes de servidor; os botões são os de components/client.
 */
import Link from "next/link";
import { approveOrderAction, regenerateSceneAction, rejectOrderAction } from "@/app/actions";
import { ActionButton, LiveStatus, RejectButton } from "@/components/client";
import { Badge, bodyClass, hintClass } from "@/components/kit";
import { StatusPill } from "@/components/ui";
import type { OrderStatus, Product } from "@/db/schema";
import type { OrderView } from "@/lib/market";
import { formatMinutes } from "@/lib/pricing";
import { PROVIDERS } from "@/lib/providers";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";
import { formatDay } from "./orders";

/** Um pedido esperando o criador: tudo o que ele precisa ver para aprovar ou recusar. */
export function ApprovalCard({
  order: o,
  share,
  liveItems,
}: {
  order: OrderView;
  /** O ganho do criador, já formatado em reais. */
  share: string;
  /** Live: os produtos que a loja pôs nela. */
  liveItems?: Product[];
}) {
  const live = o.kind === "live";
  const full = o.format === "full_body";
  return (
    <article id={`pedido-${o.id}`} className="scroll-mt-24 rounded-3xl bg-white p-4 ring-1 ring-black/10 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold text-ink">{o.productName}</h3>
            <Badge tone={live ? "info" : "neutral"}>{live ? "Live" : PROVIDERS[o.provider].label}</Badge>
          </div>
          <p className={hintClass}>
            De {o.sellerName} · {MARKETPLACE_LABEL[o.marketplace]} · {formatMinutes(o.billedMinutes)}
            {o.script ? ` · categoria: ${o.script.categoria}` : ""} · {formatDay(o.paidAt ?? o.createdAt)}
          </p>
        </div>
        <p className="text-right">
          <span className="block text-lg font-black tracking-tight text-emerald-700 tabular-nums">+{share}</span>
          <span className={hintClass}>para você</span>
        </p>
      </header>

      <blockquote className="mt-4 rounded-2xl bg-stone-50 px-4 py-3 text-[15px] leading-relaxed text-ink ring-1 ring-black/5">
        {live ? `Live: ${o.productDetails}` : o.script?.fala}
      </blockquote>

      {live && (
        <p className={`mt-3 ${bodyClass}`}>
          {liveItems?.length
            ? `Produtos: ${liveItems.map((p) => p.name).join(" · ")}`
            : "Sem produtos da loja: o avatar usa a sua vitrine."}
        </p>
      )}
      {o.script && o.script.alertas.length > 0 && (
        <p className="mt-3 text-xs font-medium text-amber-800">Ajustes da revisão: {o.script.alertas.join(" · ")}</p>
      )}
      {full && <SceneApproval order={o} />}

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-black/5 pt-4">
        {(!full || o.sceneImageUrl) && (
          <ActionButton
            action={approveOrderAction.bind(null, o.id)}
            label={live ? "Aprovar a live" : full ? "Aprovar o roteiro e a foto" : "Aprovar o roteiro"}
            variant="primary"
          />
        )}
        <RejectButton action={rejectOrderAction.bind(null, o.id)} />
        <Link href={`/pedidos/${o.id}`} className="ml-auto text-sm font-semibold text-brand-2 hover:underline">
          Ver o pedido
        </Link>
      </div>
    </article>
  );
}

/**
 * Corpo inteiro: a foto de você com o produto na mão, que o vídeo anima. O
 * modelo de imagem pode mexer um pouco no rosto, por isso ela é aprovada aqui.
 */
function SceneApproval({
  order,
}: {
  order: { id: string; status: OrderStatus; sceneJobId: string | null; sceneImageUrl: string | null; statusReason: string | null };
}) {
  const making = Boolean(order.sceneJobId && !order.sceneImageUrl);
  return (
    <div className="mt-4 grid gap-3 rounded-2xl bg-stone-50 p-4 ring-1 ring-black/5 sm:grid-cols-[auto_1fr] sm:items-start">
      {making && <LiveStatus orderId={order.id} status={order.status} step="scene" every={4000} />}
      {order.sceneImageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- cena no R2
        <img
          src={order.sceneImageUrl}
          alt="Você com o produto na mão"
          className="aspect-[9/16] w-32 rounded-xl object-cover ring-1 ring-black/5"
        />
      ) : (
        <div aria-hidden className={`aspect-[9/16] w-32 rounded-xl bg-black/5 ${making ? "animate-pulse" : ""}`} />
      )}
      <div className="grid content-start gap-2">
        <p className="text-sm font-semibold text-ink">Vídeo de corpo inteiro: a sua foto com o produto</p>
        {order.sceneImageUrl ? (
          <p className={hintClass}>
            Confira se é você, do seu jeito, e se o produto está certo. O vídeo anima esta foto com a fala acima.
          </p>
        ) : making ? (
          <p className={hintClass}>Montando a foto com o produto… leva uns segundos.</p>
        ) : (
          <p className="text-xs font-medium text-amber-800">
            {order.statusReason ?? "A foto com o produto ainda não foi montada."}
          </p>
        )}
        {!making && (
          <div>
            <ActionButton action={regenerateSceneAction.bind(null, order.id)} label="Montar outra foto" />
          </div>
        )}
      </div>
    </div>
  );
}

/** Uma linha de pedido nas listas (painel e abas): produto, quem pediu, valor e status. */
export function OrderRow({ order: o, amount }: { order: OrderView; amount: string }) {
  return (
    <li>
      <Link
        href={`/pedidos/${o.id}`}
        className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 rounded-2xl px-3 py-3 transition hover:bg-black/[0.03] focus-visible:outline-2 focus-visible:outline-brand-2 sm:grid-cols-[1fr_auto_auto]"
      >
        <span className="min-w-0">
          <span className="block truncate font-semibold text-ink">{o.productName}</span>
          <span className="block truncate text-xs text-muted">
            {o.selfUse ? "Para você" : o.sellerName} · {o.kind === "live" ? "live" : "vídeo"} · {formatDay(o.createdAt)}
          </span>
        </span>
        <span className="text-right text-sm font-semibold text-ink tabular-nums">
          {amount}
          {o.selfUse && <span className="block text-xs font-normal text-muted">uso próprio</span>}
        </span>
        <span className="col-span-2 sm:col-span-1 sm:justify-self-end">
          <StatusPill status={o.status} kind={o.kind} />
        </span>
      </Link>
    </li>
  );
}
