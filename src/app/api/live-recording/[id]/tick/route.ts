import * as z from "zod/v4";
import { rejectCrossSite } from "@/lib/guard";
import { LiveError, tickLive } from "@/lib/live";
import { NO_STORE, ownLiveRecord } from "../owner";

const Body = z.object({ close: z.boolean().optional() });

/**
 * Sinal de vida da gravação ao vivo: devolve os segundos que restam e, com
 * `close: true` (fim da gravação), fecha a conta da sessão com o que a Anam mediu.
 */
export async function POST(request: Request, ctx: RouteContext<"/api/live-recording/[id]/tick">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  if (!(await ownLiveRecord(id))) return Response.json({ error: "Minutos não encontrados." }, { status: 404, headers: NO_STORE });
  const parsed = Body.safeParse(await request.json().catch(() => ({})));
  try {
    return Response.json(await tickLive(id, parsed.success && parsed.data.close === true), { headers: NO_STORE });
  } catch (err) {
    if (err instanceof LiveError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "live_record.tick_failed", orderId: id, error: String(err) }));
    return Response.json({ error: "Não deu para medir a gravação." }, { status: 500, headers: NO_STORE });
  }
}
