/**
 * Vídeo de produto renderizado no servidor da Anam (POST /v1/avatar-videos):
 * o avatar fala o roteiro e a Anam devolve um MP4 768×1152, sem passar pela
 * compressão da sessão ao vivo. Depois da aprovação, startRender pede o vídeo;
 * a página do pedido consulta o status, e syncRender copia o MP4 para o R2
 * quando fica pronto (`render_source_key`). O selo "Avatar de IA · #publi"
 * precisa ficar no arquivo, e o Worker não recodifica vídeo: a página do pedido
 * toca esse MP4 num canvas com o selo e manda o vídeo final pelo mesmo envio da
 * gravação (claimFinish e saveRecording em lib/recording.ts). Se a Anam recusa
 * o pedido (plano sem vídeos, limite de sessões), o navegador grava como antes.
 * O vídeo de corpo inteiro (lib/full-body.ts) usa o mesmo caminho com o
 * OmniHuman ou o Kling na fal (pelo `provider` do pedido): o id do trabalho fica
 * em `render_job_id` com o prefixo "fal:". Sem reserva no navegador: ele gravaria só o rosto, não o que foi pago.
 * O vídeo próprio (lib/own-video.ts) tem dois trabalhos na fal: o clone da voz
 * ("clone:") e, com a voz pronta, a sincronia da boca ("sync:").
 * Só no servidor.
 */

import { videoFaceUrl } from "./video-photo";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { orders } from "@/db/schema";
import { AnamError, createAvatarVideo, deleteAvatarVideo, getAvatarVideo, type AnamAvatarVideo } from "./anam";
import { FalError, falPoll, falSubmit } from "./fal";
import { FullBodyError, startFullBodyVideo, VIDEO_MODELS, videoInput, videoProvider, videoUrl } from "./full-body";
import { getOrder, hasLiveVideo } from "./market";
import { copyToBlob, deleteBlobs, publicUrl } from "./media";
import { CLONE_MODEL, clonedVoiceId, LIPSYNC_MODEL, OwnVideoError, ownVideoStockVoice, startLipsync, startVoiceClone } from "./own-video";

function log(event: string, data: Record<string, unknown>) {
  console.log(JSON.stringify({ event, ...data }));
}

/** Onde fica no R2 o MP4 da Anam, ainda sem o selo. */
export function renderSourceKey(orderId: string, attempt: number): string {
  return `renders/${orderId}-v${attempt}.mp4`;
}

/** O que fazer com o estado de um vídeo da Anam. */
export function renderOutcome(v: Pick<AnamAvatarVideo, "status" | "content" | "failure">):
  | { kind: "wait" }
  | { kind: "done"; url: string }
  | { kind: "failed"; reason: string } {
  if (v.status === "completed") {
    const url = v.content?.available ? v.content.url : null;
    return url ? { kind: "done", url } : { kind: "failed", reason: "A Anam terminou, mas o arquivo do vídeo não veio." };
  }
  if (v.status === "failed" || v.status === "cancelled") {
    return { kind: "failed", reason: "A Anam não conseguiu gravar o vídeo. Tente de novo." };
  }
  return { kind: "wait" };
}

/**
 * Pede o vídeo à Anam para um pedido que acabou de ir para "gerando". Devolve
 * false quando a Anam recusa: o pedido fica para a gravação no navegador.
 */
export async function startRender(orderId: string): Promise<boolean> {
  const order = await getOrder(orderId);
  if (!order || order.kind !== "video" || order.status !== "generating" || !order.script) return false;
  if (order.format === "full_body") return startFullBodyRender(order);
  if (order.format === "own_video") return startOwnVideoRender(order);
  if (order.format === "avatar_voice") return startAvatarVoiceRender(order);
  if (!hasLiveVideo(order.creator)) return false;
  try {
    const job = await createAvatarVideo({
      script: order.script.fala,
      avatarId: order.creator.anamAvatarId,
      voiceId: order.creator.anamVoiceId,
      // Uma tentativa, um vídeo: repetir a chamada não cria outro.
      idempotencyKey: `avatara-${order.id}-v${order.videoAttempts}`,
    });
    const saved = await db
      .update(orders)
      .set({ renderJobId: job.id })
      .where(and(eq(orders.id, orderId), eq(orders.status, "generating"), eq(orders.videoAttempts, order.videoAttempts)))
      .returning({ id: orders.id });
    log("render.started", { orderId, job: job.id, saved: saved.length > 0 });
    return saved.length > 0;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "render.start_failed",
        orderId,
        status: err instanceof AnamError ? err.status : undefined,
        error: String(err),
      }),
    );
    return false;
  }
}

/** O prefixo do id de um trabalho da fal (OmniHuman ou Kling) em `render_job_id`. */
const FAL_PREFIX = "fal:";

type RenderOrder = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

/**
 * Corpo inteiro: a voz e o vídeo do provedor (lib/full-body.ts). Se não der, o pedido
 * vai para "falhou", com "Tentar de novo"; não há gravação no navegador.
 */
async function startFullBodyRender(order: RenderOrder): Promise<boolean> {
  const fail = (statusReason: string) =>
    db
      .update(orders)
      .set({ status: "failed", statusReason })
      .where(and(eq(orders.id, order.id), eq(orders.status, "generating"), eq(orders.videoAttempts, order.videoAttempts)));
  if (!order.sceneImageUrl || !order.script) {
    await fail("A cena com o produto não está pronta.");
    return false;
  }
  const provider = videoProvider(order);
  try {
    const requestId = await startFullBodyVideo({
      orderId: order.id,
      provider,
      fala: order.script.fala,
      sceneImageUrl: order.sceneImageUrl,
      gender: order.creator.liveAvatar?.gender ?? "F",
      voiceId: order.creator.falVoiceId,
    });
    const saved = await db
      .update(orders)
      .set({ renderJobId: `${FAL_PREFIX}${requestId}` })
      .where(and(eq(orders.id, order.id), eq(orders.status, "generating"), eq(orders.videoAttempts, order.videoAttempts)))
      .returning({ id: orders.id });
    log("render.started", { orderId: order.id, job: requestId, model: VIDEO_MODELS[provider], saved: saved.length > 0 });
    return saved.length > 0;
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "render.full_body_start_failed",
        orderId: order.id,
        status: err instanceof FalError ? err.status : undefined,
        error: String(err),
      }),
    );
    await fail(err instanceof FullBodyError ? err.message : "Não deu para começar o vídeo de corpo inteiro. Tente de novo.");
    return false;
  }
}

/**
 * "Com o meu avatar": o retrato do avatar fala o áudio da gravação do criador
 * (OmniHuman ou Kling na fal). Grava o trabalho "fal:"; o resto segue como o corpo inteiro.
 */
async function startAvatarVoiceRender(order: RenderOrder): Promise<boolean> {
  const audioUrl = order.sourceAudioKey ? publicUrl(order.sourceAudioKey) : null;
  if (!audioUrl) {
    await failRender(order, "O áudio da gravação não está mais aqui. Faça um pedido novo.");
    return false;
  }
  const provider = videoProvider(order);
  try {
    const requestId = await falSubmit(
      VIDEO_MODELS[provider],
      videoInput(provider, {
        // A "Foto para os vídeos" (lib/video-photo.ts) se houver: é o que mais faz o vídeo se parecer com a pessoa.
        sceneImageUrl: videoFaceUrl(order.creator) ?? order.creator.imageUrl,
        audioUrl,
        durationMs: (order.sourceSeconds ?? 60) * 1000,
        prompt: "The person talks to the camera naturally, with friendly expressions and small natural head and hand movements.",
      }),
    );
    const saved = await saveJob(order, `${FAL_PREFIX}${requestId}`);
    log("render.started", { orderId: order.id, job: requestId, model: VIDEO_MODELS[provider], saved });
    return saved;
  } catch (err) {
    console.error(JSON.stringify({ event: "render.avatar_voice_start_failed", orderId: order.id, error: String(err) }));
    await failRender(order, err instanceof FullBodyError ? err.message : "Não deu para começar o vídeo com o seu avatar. Tente de novo.");
    return false;
  }
}

/** Os prefixos dos trabalhos do vídeo próprio em `render_job_id`. */
const CLONE_PREFIX = "clone:";
const SYNC_PREFIX = "sync:";

/** Grava o próximo trabalho do pedido, se ele ainda está gerando nesta tentativa. */
async function saveJob(order: RenderOrder, jobId: string, from?: string): Promise<boolean> {
  const where = [eq(orders.id, order.id), eq(orders.status, "generating"), eq(orders.videoAttempts, order.videoAttempts)];
  if (from) where.push(eq(orders.renderJobId, from));
  const saved = await db
    .update(orders)
    .set({ renderJobId: jobId })
    .where(and(...where))
    .returning({ id: orders.id });
  return saved.length > 0;
}

/** O pedido falhou nesta tentativa ("Tentar de novo" refaz do começo). */
async function failRender(order: RenderOrder, statusReason: string): Promise<void> {
  await db
    .update(orders)
    .set({ status: "failed", statusReason })
    .where(and(eq(orders.id, order.id), eq(orders.status, "generating"), eq(orders.videoAttempts, order.videoAttempts)));
}

/** A fala na voz escolhida e a sincronia da boca na fila; grava o trabalho "sync:". */
async function queueLipsync(order: RenderOrder, voiceId: string, from?: string): Promise<boolean> {
  if (!order.script || !order.sourceVideoKey) throw new OwnVideoError("O vídeo que você mandou não está mais aqui.");
  const requestId = await startLipsync({ fala: order.script.fala, voiceId, videoKey: order.sourceVideoKey });
  const saved = await saveJob(order, `${SYNC_PREFIX}${requestId}`, from);
  log("render.lipsync_started", { orderId: order.id, job: requestId, saved });
  return saved;
}

/**
 * Vídeo próprio: com o trecho do áudio, põe o clone da voz na fila (a página
 * segue com syncRender); sem ele, já vai para a fala e a boca com a voz padrão.
 */
async function startOwnVideoRender(order: RenderOrder): Promise<boolean> {
  try {
    if (order.sourceAudioKey) {
      const requestId = await startVoiceClone(order.sourceAudioKey);
      const saved = await saveJob(order, `${CLONE_PREFIX}${requestId}`);
      log("render.clone_started", { orderId: order.id, job: requestId, saved });
      return saved;
    }
    const voice = ownVideoStockVoice(order.creator);
    if (!voice) throw new OwnVideoError("Não há voz para este avatar. Mande um vídeo com você falando.");
    return await queueLipsync(order, voice);
  } catch (err) {
    console.error(JSON.stringify({ event: "render.own_video_start_failed", orderId: order.id, error: String(err) }));
    await failRender(order, err instanceof OwnVideoError ? err.message : "Não deu para começar o seu vídeo. Tente de novo.");
    return false;
  }
}

/** O clone da voz voltou: com a voz, segue para a fala e a boca; sem ela, o pedido falha. */
async function advanceClone(order: RenderOrder, jobId: string): Promise<void> {
  const job = await falPoll<unknown>(CLONE_MODEL, jobId.slice(CLONE_PREFIX.length));
  if (job.kind === "wait") return;
  const voiceId = job.kind === "done" ? clonedVoiceId(job.output) : null;
  if (!voiceId) {
    console.error(JSON.stringify({ event: "render.clone_failed", orderId: order.id, reason: job.kind === "failed" ? job.reason : "sem voz" }));
    await failRender(order, "Não deu para copiar a sua voz: o vídeo precisa de uns 10 segundos de você falando, sem música. Tente de novo.");
    return;
  }
  try {
    await queueLipsync(order, voiceId, jobId);
  } catch (err) {
    console.error(JSON.stringify({ event: "render.lipsync_start_failed", orderId: order.id, error: String(err) }));
    await failRender(order, err instanceof OwnVideoError ? err.message : "Não deu para gerar a fala na sua voz. Tente de novo.");
  }
}

/** O modelo na fal de um trabalho em `render_job_id`. */
function falModel(order: RenderOrder, jobId: string): string {
  return jobId.startsWith(SYNC_PREFIX) ? LIPSYNC_MODEL : VIDEO_MODELS[videoProvider(order)];
}

/** O estado de um trabalho da fal, no mesmo formato do da Anam; o modelo vem do provedor do pedido. */
async function falOutcome(order: RenderOrder, jobId: string): Promise<ReturnType<typeof renderOutcome>> {
  const prefix = jobId.startsWith(SYNC_PREFIX) ? SYNC_PREFIX : FAL_PREFIX;
  const job = await falPoll<unknown>(falModel(order, jobId), jobId.slice(prefix.length));
  if (job.kind === "wait") return { kind: "wait" };
  const url = job.kind === "done" ? videoUrl(job.output) : null;
  if (!url) {
    console.error(
      JSON.stringify({
        event: "render.full_body_failed",
        orderId: order.id,
        job: jobId,
        reason: job.kind === "failed" ? job.reason : "sem vídeo",
      }),
    );
    return {
      kind: "failed",
      reason:
        prefix === SYNC_PREFIX
          ? "A sincronia da boca não saiu: confira se o seu rosto aparece bem no vídeo e tente de novo."
          : order.format === "avatar_voice"
            ? "O vídeo com o seu avatar não saiu. Tente de novo."
            : "O vídeo de corpo inteiro não saiu. Tente de novo.",
    };
  }
  return { kind: "done", url };
}

/**
 * Confere o vídeo na Anam e fecha o pedido: pronto (copiado para o R2) ou
 * falhou (a tela oferece "Tentar de novo"). A licença pausada também encerra.
 */
export async function syncRender(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  // Com o MP4 já no R2, falta só a página pôr o selo.
  if (!order || order.status !== "generating" || !order.renderJobId || order.renderSourceKey) return;
  const jobId = order.renderJobId;
  const finish = async (patch: Partial<typeof orders.$inferInsert>) => {
    const res = await db
      .update(orders)
      .set(patch)
      .where(and(eq(orders.id, orderId), eq(orders.status, "generating"), eq(orders.renderJobId, jobId)))
      .returning({ id: orders.id });
    return res.length > 0;
  };

  const onFal = jobId.startsWith(FAL_PREFIX) || jobId.startsWith(SYNC_PREFIX) || jobId.startsWith(CLONE_PREFIX);
  if (!order.creator.licenseActive || order.creator.consentStatus !== "accepted") {
    await finish({ status: "failed", statusReason: "O criador pausou a licença do avatar." });
    if (!onFal) await deleteAvatarVideo(jobId).catch(() => undefined);
    return;
  }

  // O clone da voz é só o primeiro passo do vídeo próprio: pronto, a sincronia vai para a fila.
  if (jobId.startsWith(CLONE_PREFIX)) return advanceClone(order, jobId);
  const outcome = onFal ? await falOutcome(order, jobId) : renderOutcome(await getAvatarVideo(jobId));
  if (outcome.kind === "wait") return;
  if (outcome.kind === "failed") {
    if (await finish({ status: "failed", statusReason: outcome.reason })) log("render.failed", { orderId, job: jobId });
    return;
  }
  const key = renderSourceKey(orderId, order.videoAttempts);
  // Sem a cópia, tenta de novo na próxima consulta (a Anam guarda o vídeo por 1 dia).
  if (!(await copyToBlob(key, outcome.url))) return;
  // O vídeo próprio: os arquivos que o criador mandou saem do R2 (o resultado já está copiado).
  const fromCreator = order.format === "own_video" || order.format === "avatar_voice";
  const sources = fromCreator ? { sourceVideoKey: null, sourceAudioKey: null } : {};
  if (await finish({ renderSourceKey: key, ...sources })) {
    log("render.done", { orderId, job: jobId });
    if (fromCreator) await deleteBlobs([order.sourceVideoKey, order.sourceAudioKey]);
    if (!onFal) await deleteAvatarVideo(jobId).catch(() => undefined);
  }
}
