import { callerKey, QuotaError, rejectCrossSite, refundQuota, takeQuota, withinBurstLimit } from "@/lib/guard";
import { LiveError, startLiveSession } from "@/lib/live";
import { NO_STORE, ownLiveRecord } from "../owner";

/**
 * Abre a sessão do avatar em áudio direto para "Gravar ao vivo com o meu avatar":
 * reserva os segundos do pacote (lib/live.ts) e devolve o token da Anam. Só o dono.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/live-recording/[id]/session">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const ip = await callerKey();
  if (!(await withinBurstLimit(`live-record:${ip ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } });
  }
  if (!(await ownLiveRecord(id))) return Response.json({ error: "Minutos não encontrados." }, { status: 404, headers: NO_STORE });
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
    console.error(JSON.stringify({ event: "live_record.start_failed", orderId: id, error: String(err) }));
    return Response.json({ error: "Não deu para abrir o avatar agora." }, { status: 500, headers: NO_STORE });
  }
}
