/**
 * Editar e cancelar um pedido de vídeo antes do pagamento. Só no servidor.
 *
 * Editar: troca o produto (nome, detalhes, preço, link) e o provedor, entre os
 * que o criador liberou com o MESMO formato do pedido (assim a foto do produto do
 * corpo inteiro continua valendo). O roteiro é refeito (cota "script"), o preço é
 * recalculado com `quote` e o minuto do provedor e, se o valor mudar, o Pix é
 * trocado por um novo. A AbacatePay não tem chamada para cancelar um Pix
 * (só create, check, simulate-payment e refund): o Pix antigo expira sozinho, e
 * um pagamento dele com o valor antigo não vale para o pedido (markOrderPaid
 * confere o valor e registra no log).
 *
 * Cancelar: antes, consulta o Pix como o "Já paguei"; se já foi pago, o pedido
 * segue como pago e nada é cancelado.
 */

import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { orders, type AvatarProvider, type Creator, type Order, type OrderStatus } from "@/db/schema";
import { checkPix, getCheckout, type PixStatus } from "./abacatepay";
import { takeQuota } from "./guard";
import {
  ensureOrderPix,
  getOrder,
  hasLiveVideo,
  checkoutPaid,
  markOrderPaid,
  setStatus,
  UnavailableError,
  type OrderView,
} from "./market";
import { parseBRLToCents } from "./money";
import { quote, videoMinutes } from "./pricing";
import { creatorProviders, isProvider, PROVIDERS, providerMinuteCents } from "./providers";
import { generateScript } from "./script";

/** Os mesmos limites do formulário do pedido (createOrderAction). */
export const EDIT_LIMITS = {
  nameMin: 2,
  nameMax: 120,
  detailsMin: 20,
  detailsMax: 3000,
  urlMax: 500,
  /** R$ 100.000,00: acima disso é erro de digitação, não preço. */
  priceMaxCents: 100_000_00,
} as const;

/** O que a edição pode mudar. */
export interface OrderEditInput {
  productName: string;
  productDetails: string;
  productPriceCents: number | null;
  productUrl: string | null;
  provider: AvatarProvider;
}

/** Erro da edição com mensagem nossa, para a tela. */
export class OrderEditError extends Error {}

/** Só um vídeo que ainda espera o Pix pode ser editado (a live não tem roteiro). */
export function canEditOrder(o: Pick<Order, "status" | "kind"> & { format?: Order["format"] }): boolean {
  return o.status === "awaiting_payment" && o.kind === "video" && !hasCreatorSource(o);
}

/** O vídeo próprio e "Com o meu avatar" vêm de uma gravação do criador: sem roteiro da IA para refazer nem produto para editar. */
export function hasCreatorSource(o: { format?: Order["format"] }): boolean {
  return o.format === "own_video" || o.format === "avatar_voice" || o.format === "live_record";
}

/** Só um pedido que ainda espera o Pix pode ser cancelado. */
export function canCancelOrder(o: Pick<Order, "status">): boolean {
  return o.status === "awaiting_payment";
}

/**
 * O que fazer com um pedido de cancelamento, pelo status gravado e pelo status
 * do Pix na AbacatePay (null: o pedido ainda não tem Pix).
 */
export function cancelDecision(status: OrderStatus, pix: PixStatus | null): "cancel" | "paid" | "changed" {
  if (status !== "awaiting_payment") return "changed";
  if (pix === "PAID") return "paid";
  return "cancel";
}

/**
 * O provedor do pedido. Um pedido antigo pode ter o provedor padrão ("anam")
 * com o formato de corpo inteiro: aí vale o primeiro provedor desse formato.
 */
export function orderProvider(o: Pick<Order, "provider" | "format">): AvatarProvider {
  if (isProvider(o.provider) && PROVIDERS[o.provider].format === o.format) return o.provider;
  // "Com o meu avatar" usa o motor de corpo inteiro (Kling ou OmniHuman) com outro formato.
  if (o.format === "avatar_voice" && isProvider(o.provider)) return o.provider;
  return Object.values(PROVIDERS).find((p) => p.format === o.format)?.id ?? "anam";
}

/**
 * Para quais provedores o pedido pode mudar: os que o criador liberou com o
 * mesmo formato do pedido. O provedor atual sempre fica (o pedido já foi feito com ele).
 */
export function switchableProviders(
  creator: Pick<Creator, "avatarProviders">,
  o: Pick<Order, "provider" | "format">,
): AvatarProvider[] {
  const current = orderProvider(o);
  const same = creatorProviders(creator).filter((p) => PROVIDERS[p].format === o.format && p !== current);
  return [current, ...same];
}

/** Lê e valida o formulário da edição. `allowed`: os provedores de switchableProviders. */
export function parseOrderEdit(
  get: (key: string) => string,
  allowed: readonly AvatarProvider[],
): { ok: true; value: OrderEditInput } | { ok: false; error: string } {
  const productName = get("productName").trim();
  const productDetails = get("productDetails").trim();
  const priceText = get("productPrice").trim();
  const url = get("productUrl").trim();
  const providerText = get("provider").trim();

  if (productName.length < EDIT_LIMITS.nameMin) return { ok: false, error: "Qual é o produto?" };
  if (productName.length > EDIT_LIMITS.nameMax) {
    return { ok: false, error: `O nome do produto tem até ${EDIT_LIMITS.nameMax} letras.` };
  }
  if (productDetails.length < EDIT_LIMITS.detailsMin) {
    return { ok: false, error: "Conte um pouco mais do produto (pelo menos uma frase)." };
  }
  let productPriceCents: number | null = null;
  if (priceText) {
    const cents = parseBRLToCents(priceText);
    if (!cents || cents > EDIT_LIMITS.priceMaxCents) return { ok: false, error: "Preço do produto inválido." };
    productPriceCents = cents;
  }
  // O link vai para o roteiro da IA: só uma URL https de verdade, nada de texto livre depois dela.
  let productUrl: string | null = null;
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { ok: false, error: "Link inválido." };
    }
    if (parsed.protocol !== "https:" || /\s/.test(url)) return { ok: false, error: "O link precisa começar com https://" };
    productUrl = parsed.href.slice(0, EDIT_LIMITS.urlMax);
  }
  // Sem campo (um provedor só na tela): fica o atual, o primeiro da lista.
  const provider = providerText || allowed[0];
  if (!isProvider(provider) || !allowed.includes(provider)) {
    return { ok: false, error: "Escolha um dos tipos de vídeo deste avatar." };
  }
  return {
    ok: true,
    value: {
      productName,
      productDetails: productDetails.slice(0, EDIT_LIMITS.detailsMax),
      productPriceCents,
      productUrl,
      provider,
    },
  };
}

/** O que mudou: o produto (pede um roteiro novo) e o provedor (só muda o preço). */
export function editChanges(
  o: Pick<Order, "productName" | "productDetails" | "productPriceCents" | "productUrl" | "provider" | "format">,
  input: OrderEditInput,
): { product: boolean; provider: boolean } {
  return {
    product:
      o.productName !== input.productName ||
      o.productDetails !== input.productDetails ||
      (o.productPriceCents ?? null) !== input.productPriceCents ||
      (o.productUrl ?? null) !== input.productUrl,
    provider: orderProvider(o) !== input.provider,
  };
}

/** O avatar ainda grava neste formato? Antes do roteiro (pago no Claude), como em createOrder. */
async function providerReady(creator: Creator, provider: AvatarProvider): Promise<boolean> {
  if (PROVIDERS[provider].format === "head") return hasLiveVideo(creator);
  const { fullBodyReady } = await import("./full-body");
  return fullBodyReady(creator);
}

/**
 * O Pix atual, ou o checkout do cartão e boleto, já foi pago? Então o pedido
 * segue como pago (markOrderPaid) e nada muda. Uma consulta que falha conta
 * como não pago, como em ensureOrderPix.
 */
async function paidMeanwhile(order: Pick<OrderView, "id" | "pixId" | "checkoutId">): Promise<boolean> {
  if (order.pixId) {
    const remote = await checkPix(order.pixId).catch(() => null);
    if (remote?.status === "PAID") {
      await markOrderPaid(order.id, undefined, order.pixId);
      return true;
    }
  }
  if (order.checkoutId && (await checkoutPaid(order.checkoutId))) {
    await markOrderPaid(order.id, undefined, undefined, order.checkoutId);
    return true;
  }
  return false;
}

/** Só grava se o pedido ainda espera o mesmo Pix (nenhum outro clique ou renovação no meio). */
function samePixWhere(order: Pick<OrderView, "id" | "pixId" | "pixAttempts">) {
  return and(
    eq(orders.id, order.id),
    eq(orders.status, "awaiting_payment"),
    eq(orders.pixAttempts, order.pixAttempts),
    order.pixId ? eq(orders.pixId, order.pixId) : isNull(orders.pixId),
  );
}

export type EditOutcome = "saved" | "unchanged" | "blocked" | "paid" | "changed";

/**
 * Salva a edição. "saved": roteiro e preço novos (e Pix novo se o valor mudou);
 * "unchanged": nada mudou, nada foi gasto; "blocked": o roteiro novo foi barrado
 * na revisão e o pedido foi para "blocked"; "paid": o Pix já tinha sido pago,
 * nada mudou; "changed": o pedido saiu de "esperando pagamento" no meio.
 */
export async function editOrder(orderId: string, input: OrderEditInput): Promise<EditOutcome> {
  const order = await getOrder(orderId);
  if (!order || !canEditOrder(order)) return "changed";
  // Licença pausada: o Pix não é renovado, e um roteiro novo seria pago à toa.
  if (!order.creator.licenseActive) throw new UnavailableError("Este avatar foi pausado pelo criador.");
  if (!switchableProviders(order.creator, order).includes(input.provider)) {
    throw new OrderEditError("Escolha um dos tipos de vídeo deste avatar.");
  }
  const changes = editChanges(order, input);
  if (!changes.product && !changes.provider) return "unchanged";
  if (!(await providerReady(order.creator, input.provider))) {
    throw new UnavailableError("Este avatar não grava mais este tipo de vídeo agora. Tente de novo mais tarde.");
  }
  // Antes de gastar o roteiro: um Pix já pago não deixa o pedido mudar.
  if (await paidMeanwhile(order)) return "paid";

  // Só o provedor mudou: o roteiro não depende dele, e não gastamos outro.
  const reuse = !changes.product && order.script && !order.script.bloqueado ? order.script : null;
  const script =
    reuse ??
    (await generateScript(
        {
          creator: order.creator,
          marketplace: order.marketplace,
          productName: input.productName,
          productPriceCents: input.productPriceCents,
          productDetails: input.productDetails,
          productUrl: input.productUrl,
        },
        () => takeQuota("script"),
      ));
  // O roteiro leva até 90 s: o Pix pode ter caído nesse meio.
  if (!reuse && (await paidMeanwhile(order))) return "paid";

  const fields = {
    productName: input.productName,
    productDetails: input.productDetails,
    productPriceCents: input.productPriceCents,
    productUrl: input.productUrl,
    provider: input.provider,
    script,
  };

  if (script.bloqueado) {
    // Como em createOrder: um produto barrado não vai para o Pix. O QR sai da tela.
    const res = await db
      .update(orders)
      .set({ ...fields, status: "blocked", statusReason: script.motivo_bloqueio, pixBrCode: null, pixQrImage: null })
      .where(samePixWhere(order))
      .returning({ id: orders.id });
    return res.length > 0 ? "blocked" : "changed";
  }

  const price = quote({
    minutes: videoMinutes(script.fala),
    licenseMinuteCents: order.creator.licenseMinuteCents,
    selfUse: order.selfUse,
    minuteCents: providerMinuteCents(input.provider),
  });
  const amountChanged = price.amountCents !== order.amountCents;
  const res = await db
    .update(orders)
    .set({
      ...fields,
      statusReason: null,
      billedMinutes: price.minutes,
      amountCents: price.amountCents,
      platformFeeCents: price.platformFeeCents,
      creatorShareCents: price.creatorShareCents,
      // Valor novo, Pix novo: ensureOrderPix cria outro logo abaixo.
      ...(amountChanged ? { pixId: null, pixBrCode: null, pixQrImage: null, pixExpiresAt: null } : {}),
    })
    .where(samePixWhere(order))
    .returning({ id: orders.id });
  if (res.length === 0) return "changed";
  if (amountChanged) {
    console.info(JSON.stringify({ event: "order.edit_pix_replaced", orderId, oldPixId: order.pixId }));
    // Sem Pix agora, a página do pedido tenta de novo (como em createOrder).
    await ensureOrderPix(orderId).catch((err) =>
      console.error(JSON.stringify({ event: "pix.create_failed", orderId, error: String(err) })),
    );
  }
  return "saved";
}

export type CancelOutcome = "cancelled" | "paid" | "changed";

/**
 * Cancela um pedido que espera o Pix. Antes, consulta o Pix na hora; se a
 * consulta falhar, não cancela (o AbacatePayError sobe com a mensagem para a tela):
 * um Pix pago sem conferir seria um pagamento perdido.
 */
export async function cancelOrder(orderId: string): Promise<CancelOutcome> {
  const order = await getOrder(orderId);
  if (!order || !canCancelOrder(order)) return "changed";
  const remote = order.pixId ? await checkPix(order.pixId) : null;
  const decision = cancelDecision(order.status, remote?.status ?? null);
  if (decision === "changed") return "changed";
  if (decision === "paid") {
    await markOrderPaid(orderId, undefined, order.pixId ?? undefined);
    return "paid";
  }
  // O cartão ou boleto também: aqui a consulta que falha não cancela, como a do Pix.
  if (order.checkoutId && (await getCheckout(order.checkoutId)).status === "PAID") {
    await markOrderPaid(orderId, undefined, undefined, order.checkoutId);
    return "paid";
  }
  // O pixId fica: um pagamento que chegue depois ainda acha o pedido (e vai para o log).
  const moved = await setStatus(orderId, ["awaiting_payment"], {
    status: "cancelled",
    statusReason: "Cancelado antes do pagamento.",
    pixBrCode: null,
    pixQrImage: null,
  });
  return moved ? "cancelled" : "changed";
}
