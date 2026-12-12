import { eq } from "drizzle-orm";
import { db } from "@/db";
import { creators, type Creator } from "@/db/schema";
import { checkImage } from "./company-rules";
import { newId } from "./ids";
import { deleteBlobs, keyFromPublicUrl, publicUrl, putBlob } from "./media";

/**
 * Imagem de capa da página pública do avatar (/avatares/[id]): o criador escolhe
 * uma foto no Perfil. Sem capa, a página mostra o retrato ou o vídeo parado do
 * avatar. A capa é só a vitrine: o rosto do avatar (Anam) não muda.
 */

export const COVER_MAX_BYTES = 8 * 1024 * 1024;

export class CoverError extends Error {}

/** Guarda a foto nova no R2 e troca a capa; a antiga sai do R2. */
export async function setCreatorCover(creator: Pick<Creator, "id" | "coverImageUrl" | "demo">, file: Blob): Promise<void> {
  // Os avatares de demonstração abrem para todo visitante: a capa deles não muda.
  if (creator.demo) throw new CoverError("Avatar de demonstração: a capa não muda.");
  const checked = await checkImage(file, COVER_MAX_BYTES);
  if (!checked.ok) throw new CoverError(checked.error);
  const key = await putBlob(`covers/${creator.id}-${newId()}.${checked.ext}`, file, checked.type);
  const url = key ? publicUrl(key) : null;
  if (!url) throw new CoverError("O envio de fotos não está configurado neste site.");
  await db.update(creators).set({ coverImageUrl: url }).where(eq(creators.id, creator.id));
  await deleteBlobs([keyFromPublicUrl(creator.coverImageUrl)]);
}

/** Volta para o retrato do avatar. */
export async function removeCreatorCover(creator: Pick<Creator, "id" | "coverImageUrl">): Promise<void> {
  await db.update(creators).set({ coverImageUrl: null }).where(eq(creators.id, creator.id));
  await deleteBlobs([keyFromPublicUrl(creator.coverImageUrl)]);
}
