import { verifyHeygenCallback } from "@/lib/heygen";
import { syncOrder } from "@/lib/market";

/**
 * Aviso da HeyGen de que um vídeo terminou. O corpo não é usado: conferimos o
 * token assinado na URL e relemos o status direto na HeyGen.
 */
export async function POST(request: Request) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get("o") ?? "";
  const token = url.searchParams.get("t") ?? "";
  if (!orderId || !verifyHeygenCallback(orderId, token)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  await syncOrder(orderId, 0).catch((err) =>
    console.error(JSON.stringify({ event: "heygen.callback_sync_failed", orderId, error: String(err) })),
  );
  return Response.json({ received: true });
}
