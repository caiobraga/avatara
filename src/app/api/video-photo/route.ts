import { crossSite, fail, NO_STORE, ownCreator } from "@/app/api/recordings/owner";
import { saveVideoPhoto, VIDEO_PHOTO_MAX_BYTES, VideoPhotoError } from "@/lib/video-photo";

/**
 * Recebe a "Foto para os vídeos" (lib/video-photo.ts): o corpo é a imagem, já
 * reduzida no navegador. Só o dono do avatar, com o consentimento aceito.
 */
export async function POST(request: Request) {
  if (crossSite(request)) return fail("Origem não permitida.", 403);
  const url = new URL(request.url);
  if (url.searchParams.get("itsMe") !== "1") return fail("Confirme que a foto é sua.", 400);
  const creator = await ownCreator(url.searchParams.get("creatorId") ?? "");
  if (!creator) return fail("Só o dono do avatar manda esta foto.", 403);
  if (creator.consentStatus !== "accepted") return fail("A foto entra depois do vídeo de consentimento aceito.", 409);
  const size = Number(request.headers.get("content-length"));
  if (!(size > 0)) return fail("A foto veio vazia.", 411);
  if (size > VIDEO_PHOTO_MAX_BYTES) return fail("A foto passa de 4 MB. Mande uma menor.", 413);
  try {
    await saveVideoPhoto(creator, await request.blob());
  } catch (err) {
    if (err instanceof VideoPhotoError) return fail(err.message, 400);
    console.error(JSON.stringify({ event: "video_photo.save_failed", creatorId: creator.id, error: String(err) }));
    return fail("Não deu para guardar a foto agora. Tente de novo.", 500);
  }
  return Response.json({ ok: true }, { headers: NO_STORE });
}
