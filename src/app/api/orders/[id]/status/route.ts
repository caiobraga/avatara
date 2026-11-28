import { getOrder, syncOrder } from "@/lib/market";

/**
 * A página do pedido consulta aqui. As APIs externas (Pix e vídeo) são
 * consultadas no máximo a cada 10 s por pedido, mesmo com várias abas abertas.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await syncOrder(id).catch((err) =>
    console.error(JSON.stringify({ event: "order.sync_failed", orderId: id, error: String(err) })),
  );
  const order = await getOrder(id);
  if (!order) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ status: order.status }, { headers: { "Cache-Control": "no-store" } });
}
