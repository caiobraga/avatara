import { callerKey, rejectCrossSite, withinBurstLimit } from "@/lib/guard";
import { getOrder } from "@/lib/market";
import { streamBlob } from "@/lib/media";
import { claimFinish, RecordingError } from "@/lib/recording";

/**
 * O vídeo que a Anam renderizou, antes do selo (lib/render.ts):
 * - GET serve o MP4 pela nossa origem, para o canvas da página poder gravá-lo;
 * - POST reserva o pedido para esta aba pôr o selo e devolve o token do envio.
 * O vídeo final vai pelo PUT de /api/orders/[id]/recording, como uma gravação.
 */

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(_request: Request, ctx: RouteContext<"/api/orders/[id]/render">) {
  const { id } = await ctx.params;
  const order = await getOrder(id);
  const source = order?.status === "generating" && order.renderSourceKey ? await streamBlob(order.renderSourceKey) : null;
  if (!source) return Response.json({ error: "not_found" }, { status: 404, headers: NO_STORE });
  return new Response(source.body, {
    headers: { ...NO_STORE, "Content-Type": "video/mp4", "Content-Length": String(source.size) },
  });
}

export async function POST(request: Request, ctx: RouteContext<"/api/orders/[id]/render">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  if (!(await withinBurstLimit(`rec:${(await callerKey()) ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } });
  }
  try {
    return Response.json(await claimFinish(id), { headers: NO_STORE });
  } catch (err) {
    if (err instanceof RecordingError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "render.claim_failed", orderId: id, error: String(err) }));
    return Response.json({ error: "Não deu agora. Tente de novo." }, { status: 500, headers: NO_STORE });
  }
}
