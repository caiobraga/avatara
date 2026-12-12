import * as z from "zod/v4";
import { rejectCrossSite } from "@/lib/guard";
import { LiveError, tickLive } from "@/lib/live";
import { canRunLive } from "@/lib/live-access";
import { getOrder } from "@/lib/market";

const NO_STORE = { "Cache-Control": "no-store" };
const Body = z.object({ close: z.boolean().optional() });

/**
 * Sinal de vida da live paga (lib/live.ts): devolve os segundos que restam e,
 * se a live não pode seguir no ar, `stop` com o motivo. `close: true` quando a
 * aba sai do ar (fetch com keepalive ao fechar): o servidor fecha a conta da
 * sessão com o que a Anam mediu. A chave do link vem só no cabeçalho.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/live/[id]/tick">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const key = request.headers.get("x-live-key");
  const order = await getOrder(id);
  if (!order || order.kind !== "live" || !(await canRunLive(order, key))) {
    return Response.json({ error: "Live não encontrada." }, { status: 404, headers: NO_STORE });
  }
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  try {
    return Response.json(await tickLive(id, parsed.success && parsed.data.close === true), { headers: NO_STORE });
  } catch (err) {
    if (err instanceof LiveError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "live.tick_failed", orderId: id, error: String(err) }));
    return Response.json({ error: "Não deu para medir a live." }, { status: 500, headers: NO_STORE });
  }
}
