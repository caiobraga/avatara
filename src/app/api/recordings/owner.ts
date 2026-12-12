import { getCloudflareContext } from "@opennextjs/cloudflare";
import { canManageCreator } from "@/app/criador/access";
import type { Recording } from "@/db/schema";
import { getCreator } from "@/lib/market";
import { getRecording, isRecordingType, RECORDING_MAX_BYTES } from "@/lib/recordings";

/** Ajudas das rotas de gravações (lib/recordings.ts): dono, origem e corpo do envio. */

export const NO_STORE = { "Cache-Control": "no-store" };
export const fail = (message: string, status: number) => Response.json({ error: message }, { status, headers: NO_STORE });

export function crossSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  return Boolean(origin && origin !== new URL(request.url).origin);
}

/** O criador, se este navegador cuida dele e ele não é de demonstração. */
export async function ownCreator(creatorId: string) {
  const creator = await getCreator(creatorId.slice(0, 60));
  if (!creator || creator.demo || !(await canManageCreator(creator))) return null;
  return creator;
}

/** A gravação, se é de um avatar deste navegador. */
export async function ownRecording(id: string): Promise<Recording | null> {
  const rec = await getRecording(id.slice(0, 40));
  if (!rec) return null;
  return (await ownCreator(rec.creatorId)) ? rec : null;
}

/** Confere tipo e tamanho antes de ler o corpo; devolve o erro ou o tipo e o tamanho. */
export function checkUpload(request: Request): Response | { type: string; size: number } {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const size = Number(request.headers.get("content-length"));
  if (!isRecordingType(type)) return fail("Mande o vídeo em MP4, WebM ou MOV.", 415);
  if (!(size > 0)) return fail("O vídeo veio vazio.", 411);
  if (size > RECORDING_MAX_BYTES) return fail("O vídeo passa de 95 MB. Grave um mais curto.", 413);
  return { type, size };
}

/** Grava o corpo do pedido no R2 em streaming. */
export async function putBody(request: Request, key: string, type: string, size: number): Promise<boolean> {
  const bucket = getCloudflareContext().env.MEDIA;
  if (!bucket || !request.body) return false;
  // O R2 só aceita um stream de tamanho conhecido: o FixedLengthStream também recusa um corpo maior que o anunciado.
  await bucket.put(key, request.body.pipeThrough(new FixedLengthStream(size)), { httpMetadata: { contentType: type } });
  return true;
}
