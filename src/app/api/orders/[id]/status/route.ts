import { getOrder, syncOrderPayment, syncVideo } from "@/lib/market";

/** A página do pedido consulta aqui: confere o Pix e o vídeo, devolve o status. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await syncOrderPayment(id).catch(() => null);
  await syncVideo(id).catch(() => null);
  const order = await getOrder(id);
  if (!order) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(
    { status: order.status },
    { headers: { "Cache-Control": "no-store" } },
  );
}
