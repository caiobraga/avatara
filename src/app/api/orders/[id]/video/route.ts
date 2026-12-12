import { getOrder } from "@/lib/market";
import { keyFromPublicUrl, streamBlob } from "@/lib/media";

/**
 * O vídeo pronto do pedido pela nossa origem, para o editor do navegador
 * (components/orders/VideoTools.tsx): um vídeo de outra origem "suja" o canvas,
 * e aí não dá para cortar, legendar nem exportar. O vídeo já é público no R2;
 * esta rota só muda a origem.
 */
export async function GET(_request: Request, ctx: RouteContext<"/api/orders/[id]/video">) {
  const { id } = await ctx.params;
  const order = await getOrder(id);
  const key = keyFromPublicUrl(order?.videoUrl);
  const blob = key ? await streamBlob(key) : null;
  if (!blob) return Response.json({ error: "Vídeo não encontrado." }, { status: 404 });
  return new Response(blob.body, {
    headers: {
      "Content-Type": blob.contentType,
      "Content-Length": String(blob.size),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
