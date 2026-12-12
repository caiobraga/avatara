/**
 * Vídeo de produto gravado no navegador: o caminho de reserva, quando a Anam
 * recusa renderizar no servidor dela (lib/render.ts). Depois da aprovação, o
 * pedido fica em "gerando" até alguém abrir a página do pedido e tocar em
 * "Gravar o vídeo": o navegador abre uma sessão da Anam, o
 * avatar fala o roteiro, a página grava em 9:16 e manda o arquivo para cá.
 *
 * Só uma aba grava por vez (compare-and-set em recording_started_at), e cada
 * aprovação abre no máximo RECORDING_MAX_CLAIMS sessões pagas. Só no servidor.
 */

import crypto from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { orders } from "@/db/schema";
import { AnamError, createSessionToken } from "./anam";
import { addOrderProductToLiveRoom, getOrder, hasLiveVideo, setStatus } from "./market";
import { deleteBlobs, publicUrl, putBlob } from "./media";

/** Uma gravação sem envio depois disso foi abandonada (aba fechada): outra aba pode gravar. */
export const RECORDING_STALE_MS = 3 * 60_000;
/** Sessões da Anam por aprovação. Depois disso o pedido vai para "failed" e pede "Tentar de novo". */
export const RECORDING_MAX_CLAIMS = 3;
/** Teto do arquivo: 60 s a 3 Mbit/s dão uns 23 MB; o resto é folga. */
export const RECORDING_MAX_BYTES = 60 * 1024 * 1024;
export const THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;

/** Recusa com a mensagem para a tela e o status HTTP. */
export class RecordingError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Extensão do arquivo pelo tipo que o navegador gravou (MP4 ou WebM), ou null para outro tipo. */
export function videoExtension(contentType: string): "mp4" | "webm" | null {
  const base = contentType.split(";")[0].trim().toLowerCase();
  if (base === "video/mp4") return "mp4";
  if (base === "video/webm") return "webm";
  return null;
}

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Abre a gravação: reserva o pedido para esta aba e devolve o token da sessão
 * da Anam, o token do envio e o texto que o avatar fala.
 */
export async function startRecording(
  orderId: string,
): Promise<{ sessionToken: string; recordingToken: string; script: string }> {
  const order = await getOrder(orderId);
  if (!order) throw new RecordingError("Pedido não encontrado.", 404);
  if (order.status !== "generating") throw new RecordingError("Este pedido não está esperando a gravação.", 409);
  // A Anam já está renderizando este vídeo no servidor dela (lib/render.ts).
  if (order.renderJobId) throw new RecordingError("Este vídeo já está sendo gravado. Recarregue a página.", 409);
  const c = order.creator;
  if (!c.licenseActive || c.consentStatus !== "accepted") {
    throw new RecordingError("O criador pausou a licença deste avatar.", 409);
  }
  if (!hasLiveVideo(c)) throw new RecordingError("Este avatar ainda não tem o rosto realista para gravar.", 409);
  if (!order.script || order.script.bloqueado) throw new RecordingError("Este pedido não tem roteiro aprovado.", 409);

  if (order.recordingClaims >= RECORDING_MAX_CLAIMS) {
    await setStatus(orderId, ["generating"], {
      status: "failed",
      statusReason: "A gravação não terminou. Tente de novo.",
      recordingStartedAt: null,
      recordingTokenHash: null,
    });
    throw new RecordingError("A gravação não terminou. Tente de novo.", 409);
  }

  const recordingToken = crypto.randomBytes(24).toString("base64url");
  const cutoff = new Date(Date.now() - RECORDING_STALE_MS).toISOString();
  const claimed = await db
    .update(orders)
    .set({
      recordingStartedAt: new Date().toISOString(),
      recordingTokenHash: hashToken(recordingToken),
      recordingClaims: sql`${orders.recordingClaims} + 1`,
    })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.status, "generating"),
        lt(orders.recordingClaims, RECORDING_MAX_CLAIMS),
        or(isNull(orders.recordingStartedAt), lt(orders.recordingStartedAt, cutoff)),
      ),
    )
    .returning({ id: orders.id });
  if (claimed.length === 0) throw new RecordingError("Outra aba já está gravando este vídeo.", 409);

  try {
    const sessionToken = await createSessionToken({
      name: c.name,
      avatarId: c.anamAvatarId,
      voiceId: c.anamVoiceId,
    });
    return { sessionToken, recordingToken, script: order.script.fala };
  } catch (err) {
    // Nenhuma sessão abriu: nada foi pago, a reserva e a tentativa voltam.
    await db
      .update(orders)
      .set({
        recordingStartedAt: null,
        recordingTokenHash: null,
        recordingClaims: sql`max(${orders.recordingClaims} - 1, 0)`,
      })
      .where(and(eq(orders.id, orderId), eq(orders.recordingTokenHash, hashToken(recordingToken))));
    console.error(JSON.stringify({ event: "recording.session_failed", orderId, error: String(err) }));
    const busy = err instanceof AnamError && err.status === 429;
    throw new RecordingError(busy ? "Os avatares estão ocupados agora. Tente em alguns minutos." : "Não deu para abrir o avatar agora.", busy ? 429 : 502);
  }
}

/**
 * O vídeo que a Anam renderizou está no R2 sem o selo (lib/render.ts): reserva
 * o pedido para esta aba pôr o selo e devolve o token do envio, que vai para
 * saveRecording como numa gravação. Não abre sessão da Anam nem conta tentativa.
 */
export async function claimFinish(orderId: string): Promise<{ recordingToken: string }> {
  const order = await getOrder(orderId);
  if (!order) throw new RecordingError("Pedido não encontrado.", 404);
  if (order.status !== "generating" || !order.renderSourceKey) {
    throw new RecordingError("Este vídeo não está esperando o selo. Recarregue a página.", 409);
  }
  if (!order.creator.licenseActive || order.creator.consentStatus !== "accepted") {
    throw new RecordingError("O criador pausou a licença deste avatar.", 409);
  }
  const recordingToken = crypto.randomBytes(24).toString("base64url");
  const cutoff = new Date(Date.now() - RECORDING_STALE_MS).toISOString();
  const claimed = await db
    .update(orders)
    .set({ recordingStartedAt: new Date().toISOString(), recordingTokenHash: hashToken(recordingToken) })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.status, "generating"),
        eq(orders.renderSourceKey, order.renderSourceKey),
        or(isNull(orders.recordingStartedAt), lt(orders.recordingStartedAt, cutoff)),
      ),
    )
    .returning({ id: orders.id });
  if (claimed.length === 0) throw new RecordingError("Outra aba já está finalizando este vídeo.", 409);
  return { recordingToken };
}

/** A aba desistiu (erro no navegador ou aba escondida): libera o pedido para gravar de novo. */
export async function releaseRecording(orderId: string, recordingToken: string): Promise<void> {
  await db
    .update(orders)
    .set({ recordingStartedAt: null, recordingTokenHash: null })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.status, "generating"),
        eq(orders.recordingTokenHash, hashToken(recordingToken)),
      ),
    );
}

/**
 * Recebe o vídeo gravado: confere o token, guarda o vídeo e a capa no R2 e
 * marca o pedido como pronto. O produto entra na sala ao vivo do avatar.
 */
export async function saveRecording(input: {
  orderId: string;
  recordingToken: string;
  video: Blob;
  thumbnail: Blob | null;
}): Promise<void> {
  const { orderId } = input;
  const tokenHash = hashToken(input.recordingToken);
  const [order] = await db
    .select({
      status: orders.status,
      tokenHash: orders.recordingTokenHash,
      attempt: orders.videoAttempts,
      sourceKey: orders.renderSourceKey,
    })
    .from(orders)
    .where(eq(orders.id, orderId));
  if (!order) throw new RecordingError("Pedido não encontrado.", 404);
  if (order.status !== "generating" || order.tokenHash !== tokenHash) {
    throw new RecordingError("Esta gravação não vale mais. Recarregue a página.", 409);
  }

  const ext = videoExtension(input.video.type);
  if (!ext) throw new RecordingError("Formato de vídeo não aceito.", 415);
  if (input.video.size === 0 || input.video.size > RECORDING_MAX_BYTES) {
    throw new RecordingError("O vídeo gravado veio vazio ou grande demais.", 413);
  }
  const thumbnail =
    input.thumbnail && input.thumbnail.type === "image/jpeg" && input.thumbnail.size <= THUMBNAIL_MAX_BYTES
      ? input.thumbnail
      : null;

  const base = `videos/${orderId}-v${order.attempt}`;
  const [videoKey, thumbKey] = await Promise.all([
    putBlob(`${base}.${ext}`, input.video, ext === "mp4" ? "video/mp4" : "video/webm"),
    thumbnail ? putBlob(`${base}.jpg`, thumbnail, "image/jpeg") : null,
  ]);
  const videoUrl = videoKey ? publicUrl(videoKey) : null;
  if (!videoUrl) throw new RecordingError("O armazenamento de vídeos não está configurado.", 503);

  const done = await db
    .update(orders)
    .set({
      status: "ready",
      statusReason: null,
      videoUrl,
      thumbnailUrl: thumbKey ? publicUrl(thumbKey) : null,
      recordingStartedAt: null,
      recordingTokenHash: null,
      renderSourceKey: null,
    })
    .where(and(eq(orders.id, orderId), eq(orders.status, "generating"), eq(orders.recordingTokenHash, tokenHash)))
    .returning({ id: orders.id });
  if (done.length === 0) throw new RecordingError("Esta gravação não vale mais. Recarregue a página.", 409);
  await addOrderProductToLiveRoom(orderId);
  // O MP4 da Anam sem o selo já virou o vídeo final.
  if (order.sourceKey) await deleteBlobs([order.sourceKey]).catch(() => undefined);
}
