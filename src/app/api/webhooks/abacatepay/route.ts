import { verifyWebhook } from "@/lib/abacatepay";
import { markCheckoutPaid, markPixPaid } from "@/lib/market";

/**
 * Webhook da AbacatePay. Confere o segredo e a assinatura HMAC do corpo cru
 * antes de tudo; um 401 não é reenviado. Em `transparent.completed` (o Pix) e
 * `checkout.completed` (cartão ou boleto) com o valor, o pedido passa para
 * "esperando o criador" (idempotente).
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  const url = new URL(request.url);
  const ok = verifyWebhook({
    rawBody,
    secretReceived:
      request.headers.get("x-webhook-secret") ?? url.searchParams.get("webhookSecret"),
    signature: request.headers.get("x-webhook-signature"),
    expectedSecret: process.env.ABACATEPAY_WEBHOOK_SECRET,
  });
  if (!ok) {
    if (!process.env.ABACATEPAY_WEBHOOK_SECRET) {
      console.error(JSON.stringify({ event: "abacatepay.webhook_secret_missing" }));
    }
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let event: {
    event?: string;
    data?: {
      transparent?: { id?: string; amount?: number; metadata?: { chargeId?: string } };
      checkout?: {
        id?: string;
        amount?: number;
        paidAmount?: number | null;
        externalId?: string | null;
        metadata?: { chargeId?: string } | null;
      };
      payerInformation?: { method?: string };
    };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }

  const t = event.data?.transparent;
  if (event.event === "transparent.completed" && t?.id) {
    // Sem o valor, não dá para conferir com o do pedido: não marca como pago. A página do
    // pedido ainda consulta o Pix na AbacatePay (syncOrder) e confirma por lá.
    if (typeof t.amount !== "number") {
      console.error(JSON.stringify({ event: "abacatepay.webhook_no_amount", pixId: t.id }));
      return Response.json({ received: true, ignored: event.event });
    }
    const { matched, changed } = await markPixPaid({
      pixId: t.id,
      chargeId: t.metadata?.chargeId,
      amountCents: t.amount,
    });
    return Response.json({ received: true, matched, changed });
  }
  const c = event.data?.checkout;
  if (event.event === "checkout.completed" && c?.id) {
    // O valor pago (sem cupom, é o total); sem ele, como no Pix, a página do pedido confirma pela consulta.
    const paid = typeof c.paidAmount === "number" ? c.paidAmount : c.amount;
    if (typeof paid !== "number") {
      console.error(JSON.stringify({ event: "abacatepay.webhook_no_amount", checkoutId: c.id }));
      return Response.json({ received: true, ignored: event.event });
    }
    const { matched, changed } = await markCheckoutPaid({
      checkoutId: c.id,
      chargeId: c.metadata?.chargeId,
      externalId: c.externalId,
      amountCents: paid,
    });
    console.info(
      JSON.stringify({ event: "checkout.paid", checkoutId: c.id, method: event.data?.payerInformation?.method ?? null, matched, changed }),
    );
    return Response.json({ received: true, matched, changed });
  }
  return Response.json({ received: true, ignored: event.event ?? null });
}
