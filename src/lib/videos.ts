/**
 * "Meus vídeos": os vídeos exportados no estúdio, guardados no R2 em partes (um
 * vídeo de 5 minutos passa do limite de uma requisição). Sem login, como os
 * pedidos: os ids ficam num cookie httpOnly deste navegador, cada um assinado
 * (HMAC com o segredo do servidor). Só quem tem o cookie lista, assiste e apaga.
 * Só no servidor.
 */

import crypto from "node:crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, inArray } from "drizzle-orm";
import { cookies } from "next/headers";
import { db } from "@/db";
import { creators, studioVideos, type StudioVideo } from "@/db/schema";
import { safeEqual } from "./crypto";
import { serverSecret } from "./guard";
import { newId } from "./ids";
import { deleteBlobs, putBlob } from "./media";

const VIDEOS_COOKIE = "avatara_videos";
export const MAX_VIDEOS = 30;
export const MAX_VIDEO_BYTES = 600 * 1024 * 1024;
/** Tamanho de cada parte do envio (o R2 pede no mínimo 5 MB, menos na última). */
export const VIDEO_PART_BYTES = 8 * 1024 * 1024;
const MAX_PART_BYTES = 12 * 1024 * 1024;
const MAX_THUMB_BYTES = 1024 * 1024;

export class VideoError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function bucket(): R2Bucket {
  const b = getCloudflareContext().env.MEDIA;
  if (!b) throw new VideoError("O armazenamento de vídeos não está configurado.", 503);
  return b;
}

// ---------------------------------------------------------------- Cookie

function videoToken(id: string): string | null {
  const secret = serverSecret();
  return secret ? crypto.createHmac("sha256", secret).update(`video:${id}`).digest("base64url") : null;
}

async function storedVideos(): Promise<string[]> {
  const jar = await cookies();
  return (jar.get(VIDEOS_COOKIE)?.value ?? "").split(",").filter((e) => /^[\w-]{6,40}\.[\w-]{43}$/.test(e));
}

/** Ids dos vídeos deste navegador (só os de assinatura válida). */
export async function myVideoIds(): Promise<string[]> {
  return (await storedVideos()).flatMap((entry) => {
    const dot = entry.indexOf(".");
    const id = entry.slice(0, dot);
    const expected = videoToken(id);
    return expected && safeEqual(entry.slice(dot + 1), expected) ? [id] : [];
  });
}

async function writeIds(ids: string[]): Promise<void> {
  const jar = await cookies();
  const entries = ids.flatMap((id) => {
    const t = videoToken(id);
    return t ? [`${id}.${t}`] : [];
  });
  jar.set(VIDEOS_COOKIE, entries.slice(0, MAX_VIDEOS).join(","), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
}

async function owns(id: string): Promise<boolean> {
  return (await myVideoIds()).includes(id);
}

// ---------------------------------------------------------------- Leitura

export type VideoView = StudioVideo & { creatorName: string };

/** Os vídeos prontos deste navegador, do mais novo para o mais velho. */
export async function listMyVideos(): Promise<VideoView[]> {
  const ids = await myVideoIds();
  if (!ids.length) return [];
  const rows = await db
    .select({ v: studioVideos, creatorName: creators.name })
    .from(studioVideos)
    .innerJoin(creators, eq(creators.id, studioVideos.creatorId))
    .where(and(inArray(studioVideos.id, ids), eq(studioVideos.status, "ready")))
    .orderBy(desc(studioVideos.createdAt));
  return rows.map((r) => ({ ...r.v, creatorName: r.creatorName }));
}

async function getOwned(id: string): Promise<StudioVideo> {
  if (!(await owns(id))) throw new VideoError("Este vídeo não é deste navegador.", 404);
  const [row] = await db.select().from(studioVideos).where(eq(studioVideos.id, id));
  if (!row) throw new VideoError("Vídeo não encontrado.", 404);
  return row;
}

// ---------------------------------------------------------------- Envio em partes

export async function startVideoUpload(input: {
  creatorId: string;
  title: string;
  contentType: string;
  sizeBytes: number;
  durationMs: number;
}): Promise<{ id: string; partBytes: number }> {
  const type = input.contentType.split(";")[0].trim().toLowerCase();
  if (type !== "video/mp4" && type !== "video/webm") throw new VideoError("Formato de vídeo não aceito.", 415);
  if (!(input.sizeBytes > 0) || input.sizeBytes > MAX_VIDEO_BYTES) throw new VideoError("O vídeo passa do tamanho máximo (600 MB).", 413);
  const mine = await myVideoIds();
  if (mine.length >= MAX_VIDEOS) throw new VideoError(`Você já tem ${MAX_VIDEOS} vídeos guardados. Apague um para guardar outro.`, 409);
  const id = newId();
  const ext = type === "video/mp4" ? "mp4" : "webm";
  const videoKey = `studio/${input.creatorId}/${id}.${ext}`;
  const upload = await bucket().createMultipartUpload(videoKey, { httpMetadata: { contentType: type } });
  await db.insert(studioVideos).values({
    id,
    creatorId: input.creatorId,
    title: input.title.trim().slice(0, 80) || "Vídeo do estúdio",
    videoKey,
    contentType: type,
    sizeBytes: input.sizeBytes,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    status: "uploading",
    uploadId: upload.uploadId,
  });
  await writeIds([id, ...mine]);
  return { id, partBytes: VIDEO_PART_BYTES };
}

/** Quantas partes um vídeo do tamanho declarado tem (a última pode ser menor). */
export function videoPartCount(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / VIDEO_PART_BYTES));
}

/**
 * Confere o Content-Length antes de ler o corpo: sem ele (ou com um valor que
 * não é número), 411; acima de `max`, 413 com a mensagem `tooBig`.
 */
function checkDeclaredLength(contentLength: string | null, max: number, tooBig: string): void {
  const length = contentLength ? Number(contentLength) : NaN;
  if (!Number.isFinite(length) || length < 0) throw new VideoError("Faltou o tamanho do envio.", 411);
  if (length > max) throw new VideoError(tooBig, 413);
}

/**
 * Uma parte do envio. Confere o dono, o número da parte e o Content-Length
 * antes de ler o corpo (`read`): quem não é dono não faz o Worker carregar nada.
 */
export async function uploadVideoPart(
  id: string,
  partNumber: number,
  contentLength: string | null,
  read: () => Promise<ArrayBuffer>,
): Promise<{ partNumber: number; etag: string }> {
  const row = await getOwned(id);
  if (row.status !== "uploading" || !row.uploadId) throw new VideoError("Este envio já terminou.", 409);
  // Nenhuma parte além das que o tamanho declarado no começo pede.
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > videoPartCount(row.sizeBytes)) {
    throw new VideoError("Parte inválida.");
  }
  checkDeclaredLength(contentLength, MAX_PART_BYTES, "Parte vazia ou grande demais.");
  const body = await read();
  if (body.byteLength === 0 || body.byteLength > MAX_PART_BYTES) throw new VideoError("Parte vazia ou grande demais.", 413);
  const part = await bucket().resumeMultipartUpload(row.videoKey, row.uploadId).uploadPart(partNumber, body);
  return { partNumber: part.partNumber, etag: part.etag };
}

export async function completeVideoUpload(id: string, parts: { partNumber: number; etag: string }[]): Promise<void> {
  const row = await getOwned(id);
  if (row.status !== "uploading" || !row.uploadId) throw new VideoError("Este envio já terminou.", 409);
  if (!parts.length) throw new VideoError("Nenhuma parte enviada.");
  if (parts.some((p) => p.partNumber > videoPartCount(row.sizeBytes))) throw new VideoError("Parte inválida.");
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber);
  const obj = await bucket().resumeMultipartUpload(row.videoKey, row.uploadId).complete(sorted);
  // O arquivo montado não pode passar do tamanho declarado no começo nem do teto.
  if (obj.size > row.sizeBytes || obj.size > MAX_VIDEO_BYTES) {
    await deleteBlobs([row.videoKey, row.thumbKey]);
    await db.delete(studioVideos).where(eq(studioVideos.id, id));
    await writeIds((await myVideoIds()).filter((x) => x !== id));
    throw new VideoError("O vídeo enviado é maior do que o informado. Tente salvar de novo.", 413);
  }
  await db
    .update(studioVideos)
    .set({ status: "ready", uploadId: null, sizeBytes: obj.size })
    .where(eq(studioVideos.id, id));
}

/** A capa do vídeo. Confere o dono e o Content-Length antes de ler o corpo (`read`). */
export async function saveVideoThumb(
  id: string,
  contentType: string,
  contentLength: string | null,
  read: () => Promise<ArrayBuffer>,
): Promise<void> {
  const row = await getOwned(id);
  checkDeclaredLength(contentLength, MAX_THUMB_BYTES, "Capa inválida.");
  const thumb = new Blob([await read()], { type: contentType });
  if (thumb.type !== "image/jpeg" || thumb.size === 0 || thumb.size > MAX_THUMB_BYTES) throw new VideoError("Capa inválida.");
  const key = `studio/${row.creatorId}/${id}-capa.jpg`;
  await putBlob(key, thumb, "image/jpeg");
  await db.update(studioVideos).set({ thumbKey: key }).where(eq(studioVideos.id, id));
}

// ---------------------------------------------------------------- Assistir, baixar, apagar

/** O arquivo do vídeo, com suporte a Range (para pular de um ponto a outro no player). */
export async function videoResponse(id: string, request: Request, download: boolean): Promise<Response> {
  const row = await getOwned(id);
  if (row.status !== "ready") throw new VideoError("Este vídeo ainda está sendo enviado.", 409);
  const range = request.headers.get("range");
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);
  const b = bucket();
  const headers = new Headers({
    "Content-Type": row.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
  if (download) {
    const ext = row.contentType === "video/mp4" ? "mp4" : "webm";
    const name = row.title.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w-]+/g, "-").slice(0, 60) || "video";
    headers.set("Content-Disposition", `attachment; filename="${name}.${ext}"`);
  }
  if (m && (m[1] || m[2])) {
    const size = row.sizeBytes;
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const obj = await b.get(row.videoKey, { range: { offset: start, length: end - start + 1 } });
    if (!obj) throw new VideoError("Arquivo não encontrado.", 404);
    headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(obj.body, { status: 206, headers });
  }
  const obj = await b.get(row.videoKey);
  if (!obj) throw new VideoError("Arquivo não encontrado.", 404);
  headers.set("Content-Length", String(obj.size));
  return new Response(obj.body, { headers });
}

export async function thumbResponse(id: string): Promise<Response> {
  const row = await getOwned(id);
  if (!row.thumbKey) return new Response(null, { status: 404 });
  const obj = await bucket().get(row.thumbKey);
  if (!obj) return new Response(null, { status: 404 });
  return new Response(obj.body, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=86400" } });
}

async function erase(row: StudioVideo): Promise<void> {
  if (row.status === "uploading" && row.uploadId) {
    await bucket()
      .resumeMultipartUpload(row.videoKey, row.uploadId)
      .abort()
      .catch(() => undefined);
  }
  await deleteBlobs([row.videoKey, row.thumbKey]);
  await db.delete(studioVideos).where(eq(studioVideos.id, row.id));
}

export async function deleteVideo(id: string): Promise<void> {
  const row = await getOwned(id);
  await erase(row);
  await writeIds((await myVideoIds()).filter((x) => x !== id));
}

/** Revogação da licença: os vídeos do estúdio têm o rosto do criador e saem junto. */
export async function deleteCreatorVideos(creatorId: string): Promise<void> {
  const rows = await db.select().from(studioVideos).where(eq(studioVideos.creatorId, creatorId));
  for (const r of rows) await erase(r);
}
