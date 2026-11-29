import { videoResponse } from "@/lib/videos";
import { fail } from "../../_shared";

/** O arquivo do vídeo (com Range, para o player). ?download=1 baixa com o nome do vídeo. */
export async function GET(request: Request, ctx: RouteContext<"/api/videos/[id]/file">) {
  const { id } = await ctx.params;
  try {
    return await videoResponse(id, request, new URL(request.url).searchParams.get("download") === "1");
  } catch (err) {
    return fail(err, "video.read_failed");
  }
}
