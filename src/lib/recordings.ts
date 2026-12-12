import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { recordings, type Recording, type RecordingLayout } from "@/db/schema";
import { newId } from "./ids";
import { deleteBlobs } from "./media";

/**
 * Gravações do criador: vídeos gravados no site (câmera, ou tela com a câmera
 * no canto) com a voz dele, sem IA e sem cobrança. Cada uma tem a página de
 * detalhes (/criador/videos/[id]) com o editor (cortar, legenda, música): a
 * versão editada pode trocar o arquivo. Os arquivos são privados no R2; o
 * navegador do criador lê pela rota /api/recordings/[id]/video.
 */

/** O Worker recebe até 100 MB por pedido. */
export const RECORDING_MAX_BYTES = 95 * 1024 * 1024;
export const RECORDING_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
/** Até 5 minutos por gravação (a 2 Mbps, uns 75 MB). */
export const RECORDING_MAX_SECONDS = 300;
/** Teto de gravações guardadas por avatar: o espaço no R2 não cresce sem fim. */
export const RECORDINGS_PER_CREATOR = 60;
export const RECORDING_TITLE_MAX = 80;

export class RecordingLibraryError extends Error {}

export const isRecordingType = (t: string): t is (typeof RECORDING_TYPES)[number] =>
  (RECORDING_TYPES as readonly string[]).includes(t);

export function recordingExt(type: string): string {
  return type === "video/quicktime" ? "mov" : type === "video/webm" ? "webm" : "mp4";
}

/** Um título limpo: sem quebra de linha, no tamanho máximo; vazio vira "Gravação de <dia>". */
export function recordingTitle(raw: string, now = new Date()): string {
  const t = raw.replace(/\s+/g, " ").trim().slice(0, RECORDING_TITLE_MAX);
  return t || `Gravação de ${now.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "short" })}`;
}

/** Uma duração válida em segundos inteiros, ou null. */
export function recordingSeconds(raw: string | null): number | null {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), RECORDING_MAX_SECONDS * 2) : null;
}

/** O layout que o navegador mandou, conferido; qualquer coisa estranha vira "upload". */
export function parseLayout(raw: string | null): RecordingLayout {
  try {
    const v = JSON.parse(raw ?? "") as { kind?: unknown; box?: Record<string, unknown> };
    if (v.kind === "camera") return { kind: "camera" };
    if (v.kind === "screen" && v.box) {
      const [x, y, w, h] = ["x", "y", "w", "h"].map((k) => Number(v.box![k]));
      const ok = [x, y, w, h].every((n) => Number.isFinite(n) && n >= 0 && n <= 1) && w > 0.05 && h > 0.05 && x + w <= 1.001 && y + h <= 1.001;
      if (ok) return { kind: "screen", box: { x, y, w, h } };
    }
  } catch {}
  return { kind: "upload" };
}

export function recordingKey(creatorId: string, type: string): string {
  return `recordings/${creatorId}-${newId()}.${recordingExt(type)}`;
}

export async function listRecordings(creatorId: string): Promise<Recording[]> {
  return db.select().from(recordings).where(eq(recordings.creatorId, creatorId)).orderBy(desc(recordings.createdAt));
}

export async function getRecording(id: string): Promise<Recording | null> {
  const [r] = await db.select().from(recordings).where(eq(recordings.id, id));
  return r ?? null;
}

export async function countRecordings(creatorId: string): Promise<number> {
  return (await db.select({ id: recordings.id }).from(recordings).where(eq(recordings.creatorId, creatorId))).length;
}

export async function createRecording(input: {
  creatorId: string;
  title: string;
  videoKey: string;
  contentType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  layout: RecordingLayout;
}): Promise<string> {
  const id = newId();
  await db.insert(recordings).values({ id, ...input });
  return id;
}

/** Troca o vídeo pela versão editada; o arquivo antigo sai do R2. */
export async function replaceRecordingVideo(
  rec: Recording,
  next: { videoKey: string; contentType: string; sizeBytes: number; durationSeconds: number | null },
): Promise<void> {
  await db
    .update(recordings)
    .set({ ...next, edits: rec.edits + 1, updatedAt: new Date().toISOString() })
    .where(and(eq(recordings.id, rec.id), eq(recordings.videoKey, rec.videoKey)));
  await deleteBlobs([rec.videoKey]);
}

export async function renameRecording(id: string, title: string): Promise<void> {
  await db
    .update(recordings)
    .set({ title: recordingTitle(title), updatedAt: new Date().toISOString() })
    .where(eq(recordings.id, id));
}

/** Apaga a gravação e o arquivo (de vez). */
export async function deleteRecording(rec: Recording): Promise<void> {
  await db.delete(recordings).where(eq(recordings.id, rec.id));
  await deleteBlobs([rec.videoKey]);
}
