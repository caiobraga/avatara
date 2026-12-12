import { recordingKey, recordingSeconds, replaceRecordingVideo } from "@/lib/recordings";
import { checkUpload, crossSite, fail, NO_STORE, ownRecording, putBody } from "../owner";

/** Salva a versão editada (o editor exporta no navegador): troca o vídeo da gravação. */
export async function PUT(request: Request, ctx: RouteContext<"/api/recordings/[id]">) {
  if (crossSite(request)) return fail("Origem não permitida.", 403);
  const rec = await ownRecording((await ctx.params).id);
  if (!rec) return fail("Gravação não encontrada.", 404);
  const checked = checkUpload(request);
  if (checked instanceof Response) return checked;
  const key = recordingKey(rec.creatorId, checked.type);
  try {
    if (!(await putBody(request, key, checked.type, checked.size))) return fail("O envio de vídeos não está configurado.", 503);
  } catch (err) {
    console.error(JSON.stringify({ event: "recording.save_failed", recordingId: rec.id, error: String(err) }));
    return fail("O envio caiu no meio. Tente de novo.", 500);
  }
  await replaceRecordingVideo(rec, {
    videoKey: key,
    contentType: checked.type,
    sizeBytes: checked.size,
    durationSeconds: recordingSeconds(new URL(request.url).searchParams.get("seconds")),
  });
  return Response.json({ ok: true }, { headers: NO_STORE });
}
