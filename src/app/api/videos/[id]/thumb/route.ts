import { saveVideoThumb, thumbResponse } from "@/lib/videos";
import { crossSite, fail, NO_STORE } from "../../_shared";

/** A capa do vídeo: GET mostra, PUT (JPEG no corpo) guarda. */
export async function GET(_request: Request, ctx: RouteContext<"/api/videos/[id]/thumb">) {
  const { id } = await ctx.params;
  try {
    return await thumbResponse(id);
  } catch (err) {
    return fail(err, "video.thumb_read_failed");
  }
}

export async function PUT(request: Request, ctx: RouteContext<"/api/videos/[id]/thumb">) {
  const blocked = crossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  try {
    await saveVideoThumb(id, request.headers.get("content-type") ?? "", request.headers.get("content-length"), () =>
      request.arrayBuffer(),
    );
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return fail(err, "video.thumb_failed");
  }
}
