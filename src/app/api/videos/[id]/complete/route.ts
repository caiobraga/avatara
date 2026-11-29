import * as z from "zod/v4";
import { rejectCrossSite } from "@/lib/guard";
import { completeVideoUpload } from "@/lib/videos";
import { fail, NO_STORE } from "../../_shared";

const Body = z.object({ parts: z.array(z.object({ partNumber: z.number().int().positive(), etag: z.string().min(1).max(200) })).max(10_000) });

/** Fecha o envio em partes: o vídeo aparece em "Meus vídeos". */
export async function POST(request: Request, ctx: RouteContext<"/api/videos/[id]/complete">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  try {
    await completeVideoUpload(id, parsed.data.parts);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return fail(err, "video.complete_failed");
  }
}
