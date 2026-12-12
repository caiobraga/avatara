import { getCloudflareContext } from "@opennextjs/cloudflare";
import { recordingExt } from "@/lib/recordings";
import { fail, ownRecording } from "../../owner";

/**
 * O vídeo de uma gravação, só para o navegador do criador. Aceita Range (o
 * player pula para qualquer ponto; o Safari exige) e `?download=1` (baixa com o título).
 */
export async function GET(request: Request, ctx: RouteContext<"/api/recordings/[id]/video">) {
  const rec = await ownRecording((await ctx.params).id);
  if (!rec) return fail("Gravação não encontrada.", 404);
  const bucket = getCloudflareContext().env.MEDIA;
  if (!bucket) return fail("O armazenamento não está configurado.", 503);

  const headers = new Headers({
    "Content-Type": rec.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=600",
  });
  if (new URL(request.url).searchParams.get("download")) {
    const name = `${rec.title.replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "gravacao"}.${recordingExt(rec.contentType)}`;
    headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
  }

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const size = rec.sizeBytes;
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const part = await bucket.get(rec.videoKey, { range: { offset: start, length: end - start + 1 } });
    if (!part) return fail("Gravação não encontrada.", 404);
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(part.body, { status: 206, headers });
  }
  const obj = await bucket.get(rec.videoKey);
  if (!obj) return fail("Gravação não encontrada.", 404);
  headers.set("Content-Length", String(obj.size));
  return new Response(obj.body, { headers });
}
