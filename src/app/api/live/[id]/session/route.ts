import { callerKey, QuotaError, rejectCrossSite, refundQuota, takeQuota, withinBurstLimit } from "@/lib/guard";
import { LiveError, startLiveSession } from "@/lib/live";
import { canRunLive } from "@/lib/live-access";
import { getOrder } from "@/lib/market";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Abre a sessão do avatar de uma live paga (lib/live.ts). A chave do link de
 * transmissão vem no cabeçalho `x-live-key`; sem ela, vale o cookie do comprador.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/live/[id]/session">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const ip = await callerKey();
  if (!(await withinBurstLimit(`paid-live:${ip ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } });
  }
  const order = await getOrder(id);
  if (!order || order.kind !== "live" || !(await canRunLive(order, request.headers.get("x-live-key")))) {
    return Response.json({ error: "Live não encontrada." }, { status: 404, headers: NO_STORE });
  }
  try {
    await takeQuota("paidLive", ip);
  } catch (err) {
    if (err instanceof QuotaError) return Response.json({ error: err.message }, { status: 429, headers: NO_STORE });
    throw err;
  }
  try {
    return Response.json(await startLiveSession(id), { headers: NO_STORE });
  } catch (err) {
    await refundQuota("paidLive", ip).catch(() => undefined);
    if (err instanceof LiveError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "live.start_failed", orderId: id, error: String(err) }));
    return Response.json({ error: "Não deu para abrir a live agora." }, { status: 500, headers: NO_STORE });
  }
}
