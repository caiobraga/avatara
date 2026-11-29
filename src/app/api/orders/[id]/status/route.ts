import { getOrderStatus, syncOrder } from "@/lib/market";

/**
 * A página do pedido consulta aqui. As APIs externas (Pix e vídeo) são
 * consultadas no máximo a cada 10 s por pedido, mesmo com várias abas abertas.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/orders/[id]/status">) {
  const { id } = await ctx.params;
  await syncOrder(id).catch((err) =>
    console.error(JSON.stringify({ event: "order.sync_failed", orderId: id, error: String(err) })),
  );
  const status = await getOrderStatus(id);
  const headers = { "Cache-Control": "no-store" };
  if (!status) return Response.json({ error: "not_found" }, { status: 404, headers });
  return Response.json({ status }, { headers });
}
