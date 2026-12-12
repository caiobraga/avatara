import { callerKey, withinBurstLimit } from "@/lib/guard";
import {
  countRecordings,
  createRecording,
  parseLayout,
  recordingKey,
  recordingSeconds,
  recordingTitle,
  RECORDINGS_PER_CREATOR,
} from "@/lib/recordings";
import { checkUpload, crossSite, fail, NO_STORE, ownCreator, putBody } from "./owner";

/**
 * Nova gravação: `?creatorId=…&seconds=…&title=…`, com o vídeo no corpo (vai
 * direto para o R2). Só o navegador do criador; devolve o id da gravação.
 */
export async function POST(request: Request) {
  if (crossSite(request)) return fail("Origem não permitida.", 403);
  const url = new URL(request.url);
  const creator = await ownCreator(String(url.searchParams.get("creatorId") ?? ""));
  if (!creator) return fail("Só o dono do avatar grava aqui.", 403);
  if (!(await withinBurstLimit(`recording:${(await callerKey()) ?? "anon"}`))) {
    return fail("Espere alguns segundos e tente de novo.", 429);
  }
  if ((await countRecordings(creator.id)) >= RECORDINGS_PER_CREATOR) {
    return fail(`Você já tem ${RECORDINGS_PER_CREATOR} gravações. Apague algumas para gravar de novo.`, 409);
  }
  const checked = checkUpload(request);
  if (checked instanceof Response) return checked;
  const key = recordingKey(creator.id, checked.type);
  try {
    if (!(await putBody(request, key, checked.type, checked.size))) return fail("O envio de vídeos não está configurado.", 503);
  } catch (err) {
    console.error(JSON.stringify({ event: "recording.upload_failed", creatorId: creator.id, error: String(err) }));
    return fail("O envio caiu no meio. Tente de novo.", 500);
  }
  const id = await createRecording({
    creatorId: creator.id,
    title: recordingTitle(String(url.searchParams.get("title") ?? "")),
    videoKey: key,
    contentType: checked.type,
    sizeBytes: checked.size,
    durationSeconds: recordingSeconds(url.searchParams.get("seconds")),
    layout: parseLayout(url.searchParams.get("layout")),
  });
  return Response.json({ id }, { headers: NO_STORE });
}
