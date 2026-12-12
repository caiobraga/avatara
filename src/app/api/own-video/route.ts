import { getCloudflareContext } from "@opennextjs/cloudflare";
import { canManageCreator } from "@/app/criador/access";
import { callerKey, withinBurstLimit } from "@/lib/guard";
import { newId } from "@/lib/ids";
import { getCreator } from "@/lib/market";
import {
  OWN_AUDIO_MAX_BYTES,
  OWN_VIDEO_MAX_BYTES,
  OWN_VIDEO_TYPES,
  ownVideoExt,
  ownVideoPrefix,
  ownVideoReady,
} from "@/lib/own-video";

/**
 * Envio dos arquivos do vídeo próprio (lib/own-video.ts), antes do pedido:
 * `?creatorId=…&kind=video` (o vídeo, até 95 MB) ou `kind=audio` (o WAV para
 * clonar a voz). O corpo vai direto para o R2, sem passar pela memória do Worker.
 * Só o navegador que cadastrou o avatar manda; devolve a chave para o pedido.
 */

const NO_STORE = { "Cache-Control": "no-store" };
const error = (message: string, status: number) => Response.json({ error: message }, { status, headers: NO_STORE });

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return error("Origem não permitida.", 403);
  const url = new URL(request.url);
  const kind = url.searchParams.get("kind");
  const creator = await getCreator(String(url.searchParams.get("creatorId") ?? "").slice(0, 60));
  if (!creator || creator.demo || !(await canManageCreator(creator))) return error("Só o dono do avatar manda o vídeo.", 403);
  if (!ownVideoReady(creator)) return error("O seu avatar não pode fazer este vídeo agora.", 409);
  if (!(await withinBurstLimit(`own-video:${(await callerKey()) ?? "anon"}`))) {
    return error("Espere alguns segundos e tente de novo.", 429);
  }

  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const length = Number(request.headers.get("content-length"));
  const audio = kind === "audio";
  if (!audio && kind !== "video") return error("Pedido inválido.", 400);
  if (audio ? type !== "audio/wav" : !(OWN_VIDEO_TYPES as readonly string[]).includes(type)) {
    return error(audio ? "Áudio inválido." : "Mande o vídeo em MP4, MOV ou WebM.", 415);
  }
  // Recusa antes de ler o corpo.
  if (!(length > 0)) return error("O arquivo veio vazio.", 411);
  if (length > (audio ? OWN_AUDIO_MAX_BYTES : OWN_VIDEO_MAX_BYTES)) {
    return error(audio ? "O áudio é grande demais." : "O vídeo passa de 95 MB. Mande um mais curto ou mais leve.", 413);
  }

  const bucket = getCloudflareContext().env.MEDIA;
  if (!bucket || !request.body) return error("O envio de arquivos não está configurado.", 503);
  const key = `${ownVideoPrefix(creator.id)}${newId()}.${audio ? "wav" : ownVideoExt(type)}`;
  try {
    // O R2 só aceita um stream de tamanho conhecido: o FixedLengthStream também recusa um corpo maior que o anunciado.
    await bucket.put(key, request.body.pipeThrough(new FixedLengthStream(length)), { httpMetadata: { contentType: type } });
  } catch (err) {
    console.error(JSON.stringify({ event: "own_video.upload_failed", creatorId: creator.id, error: String(err) }));
    return error("O envio caiu no meio. Tente de novo.", 500);
  }
  return Response.json({ key }, { headers: NO_STORE });
}
