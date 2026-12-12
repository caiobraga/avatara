import { eq } from "drizzle-orm";
import { db } from "@/db";
import { creators, type Creator } from "@/db/schema";
import { checkImage } from "./company-rules";
import { newId } from "./ids";
import { deleteBlobs, getBlob, keyFromPublicUrl, publicUrl, putBlob } from "./media";

/**
 * "Foto para os vídeos": uma foto nítida e bem iluminada do rosto, que o criador
 * manda em Meu avatar. Os modelos de vídeo da fal (corpo inteiro e "Com o meu
 * avatar") partem dela, e não do retrato que a Anam refaz (pequeno e já gerado
 * por IA): é o que mais pesa para o vídeo se parecer com a pessoa. A mesma foto
 * pode refazer o avatar ao vivo, pela prévia do visual (lib/look.ts).
 */

/** Até 4,4 MB: a Anam aceita até 4,5 MB, e a foto pode virar o avatar ao vivo. */
export const VIDEO_PHOTO_MAX_BYTES = 4_400_000;

export class VideoPhotoError extends Error {}

/** A foto do rosto para os modelos de vídeo: a foto para os vídeos, ou o retrato do avatar. */
export function videoFaceUrl(c: Pick<Creator, "videoPhotoKey" | "imageUrl">): string | null {
  return (c.videoPhotoKey ? publicUrl(c.videoPhotoKey) : null) ?? c.imageUrl;
}

/** Guarda a foto nova (confere o arquivo pelo conteúdo) e apaga a anterior. */
export async function saveVideoPhoto(creator: Pick<Creator, "id" | "videoPhotoKey">, photo: Blob): Promise<void> {
  const checked = await checkImage(photo, VIDEO_PHOTO_MAX_BYTES);
  if (!checked.ok) throw new VideoPhotoError(checked.error);
  const key = `video-photos/${creator.id}-${newId()}.${checked.ext}`;
  if (!(await putBlob(key, new Blob([await photo.arrayBuffer()], { type: checked.type }), checked.type))) {
    throw new VideoPhotoError("O armazenamento de fotos não está configurado.");
  }
  await db.update(creators).set({ videoPhotoKey: key }).where(eq(creators.id, creator.id));
  await deleteBlobs([creator.videoPhotoKey]);
}

export async function removeVideoPhoto(creator: Pick<Creator, "id" | "videoPhotoKey">): Promise<void> {
  await db.update(creators).set({ videoPhotoKey: null }).where(eq(creators.id, creator.id));
  await deleteBlobs([creator.videoPhotoKey]);
}

/**
 * Põe uma cópia da foto como prévia do visual: o criador confere lado a lado e,
 * em "Usar este visual", o avatar ao vivo é refeito com ela. É uma cópia porque
 * usar o visual apaga a prévia.
 */
export async function videoPhotoToLook(creator: Pick<Creator, "id" | "videoPhotoKey" | "lookPreviewUrl">): Promise<void> {
  const photo = creator.videoPhotoKey ? await getBlob(creator.videoPhotoKey) : null;
  if (!photo) throw new VideoPhotoError("Mande a foto para os vídeos primeiro.");
  const ext = creator.videoPhotoKey!.split(".").pop() ?? "jpg";
  const key = await putBlob(`looks/${creator.id}-foto-${newId()}.${ext}`, photo, photo.type || "image/jpeg");
  const url = key ? publicUrl(key) : null;
  if (!url) throw new VideoPhotoError("O armazenamento de fotos não está configurado.");
  await db.update(creators).set({ lookPreviewUrl: url, lookJobId: null }).where(eq(creators.id, creator.id));
  await deleteBlobs([keyFromPublicUrl(creator.lookPreviewUrl)]);
}
