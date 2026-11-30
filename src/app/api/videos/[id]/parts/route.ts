import { uploadVideoPart } from "@/lib/videos";
import { crossSite, fail, NO_STORE } from "../../_shared";

/** Uma parte do vídeo (?n=1, 2, …), com os bytes no corpo. */
export async function PUT(request: Request, ctx: RouteContext<"/api/videos/[id]/parts">) {
  const blocked = crossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const n = Number(new URL(request.url).searchParams.get("n"));
  try {
    return Response.json(await uploadVideoPart(id, n, await request.arrayBuffer()), { headers: NO_STORE });
  } catch (err) {
    return fail(err, "video.part_failed");
  }
}
