"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/app/actions";
import { AbacatePayError } from "@/lib/abacatepay";
import { canManageOrder } from "@/lib/company";
import { QuotaError } from "@/lib/guard";
import { ensureOrderCheckout, getOrder, UnavailableError } from "@/lib/market";
import {
  cancelOrder,
  canCancelOrder,
  canEditOrder,
  editOrder,
  OrderEditError,
  parseOrderEdit,
  switchableProviders,
  type CancelOutcome,
  type EditOutcome,
} from "@/lib/order-edit";
import { ScriptConfigError, ScriptRetryError } from "@/lib/script";

const ORDER_CHANGED = "Este pedido já mudou de etapa. Recarregue a página.";
const NOT_YOURS = "Só quem fez o pedido (ou a empresa dele) pode mudar este pedido.";

/** Recusa que a própria action decide. Não é exportada: um arquivo "use server" só exporta actions. */
class ActionError extends Error {}

/** Só mensagens que fomos nós que escrevemos chegam à tela; o resto vira uma genérica. */
function errorMessage(err: unknown, fallback: string): string {
  if (
    err instanceof ActionError ||
    err instanceof OrderEditError ||
    err instanceof QuotaError ||
    err instanceof ScriptConfigError ||
    err instanceof ScriptRetryError ||
    err instanceof UnavailableError ||
    err instanceof AbacatePayError
  ) {
    return err.message;
  }
  return fallback;
}

/** O pedido, se este navegador pode mexer nele (fez o pedido, ou é da empresa dele). */
async function requireManagedOrder(orderId: string) {
  const order = await getOrder(orderId);
  if (!order) throw new ActionError("Pedido não encontrado.");
  if (!(await canManageOrder(order))) throw new ActionError(NOT_YOURS);
  return order;
}

/** "Editar pedido": produto, preço, link e o tipo de vídeo, antes do pagamento. */
export async function editOrderAction(orderId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  let outcome: EditOutcome;
  try {
    const order = await requireManagedOrder(orderId);
    if (!canEditOrder(order)) throw new ActionError(ORDER_CHANGED);
    const parsed = parseOrderEdit(
      (k) => String(formData.get(k) ?? ""),
      switchableProviders(order.creator, order),
    );
    if (!parsed.ok) return { error: parsed.error };
    outcome = await editOrder(orderId, parsed.value);
  } catch (err) {
    if (!(err instanceof ActionError)) {
      console.error(JSON.stringify({ event: "order.edit_failed", orderId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para salvar agora. Tente de novo em instantes.") };
  }
  switch (outcome) {
    case "unchanged":
      return { ok: "Nada mudou." };
    case "changed":
      return { error: ORDER_CHANGED };
    case "paid":
      return redirect(`/pedidos/${orderId}?aviso=ja-pago`);
    case "blocked":
      return redirect(`/pedidos/${orderId}?aviso=barrado`);
    case "saved":
      refresh();
      return { ok: "Pedido atualizado. Se o valor mudou, pague só o Pix novo." };
  }
}

/**
 * "Pagar com cartão ou boleto": abre (ou reabre) o checkout da AbacatePay do
 * pedido e leva o comprador à página de pagamento dela. No fim, ela volta para
 * a página do pedido, que confirma o pagamento.
 */
export async function payByCardAction(orderId: string): Promise<FormState> {
  let url: string;
  try {
    const order = await requireManagedOrder(orderId);
    if (order.status !== "awaiting_payment") throw new ActionError(ORDER_CHANGED);
    url = await ensureOrderCheckout(orderId);
  } catch (err) {
    if (!(err instanceof ActionError)) {
      console.error(JSON.stringify({ event: "checkout.open_failed", orderId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para abrir o pagamento com cartão agora. Tente de novo em instantes.") };
  }
  redirect(url);
}

/** "Cancelar pedido": confere o Pix (e o cartão ou boleto) antes; pago, o pedido segue e nada é cancelado. */
export async function cancelOrderAction(orderId: string): Promise<FormState> {
  let outcome: CancelOutcome;
  try {
    const order = await requireManagedOrder(orderId);
    if (!canCancelOrder(order)) throw new ActionError(ORDER_CHANGED);
    outcome = await cancelOrder(orderId);
  } catch (err) {
    if (!(err instanceof ActionError)) {
      console.error(JSON.stringify({ event: "order.cancel_failed", orderId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para cancelar agora. Tente de novo em instantes.") };
  }
  if (outcome === "changed") return { error: ORDER_CHANGED };
  redirect(`/pedidos/${orderId}?aviso=${outcome === "paid" ? "ja-pago" : "cancelado"}`);
}
