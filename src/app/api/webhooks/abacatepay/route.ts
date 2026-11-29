import { verifyWebhook } from "@/lib/abacatepay";
import { markPixPaid } from "@/lib/market";

/**
 * Webhook da AbacatePay. Confere o segredo e a assinatura HMAC do corpo cru
 * antes de tudo; um 401 não é reenviado. Em `transparent.completed`, o pedido
 * passa para "esperando o criador" (idempotente).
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
    data?: { transparent?: { id?: string; amount?: number; metadata?: { chargeId?: string } } };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }

  const t = event.data?.transparent;
  if (event.event === "transparent.completed" && t?.id) {
    const { matched, changed } = await markPixPaid({
      pixId: t.id,
      chargeId: t.metadata?.chargeId,
      amountCents: typeof t.amount === "number" ? t.amount : undefined,
    });
    return Response.json({ received: true, matched, changed });
  }
  return Response.json({ received: true, ignored: event.event ?? null });
}
