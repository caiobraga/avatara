import { deleteVideo } from "@/lib/videos";
import { crossSite, fail, NO_STORE } from "../_shared";

/** Apaga um vídeo guardado (o arquivo, a capa e o registro). */
export async function DELETE(request: Request, ctx: RouteContext<"/api/videos/[id]">) {
  const blocked = crossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    await deleteVideo(id);
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return fail(err, "video.delete_failed");
  }
}
