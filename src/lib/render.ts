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
 * Só no servidor.
 */

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { orders } from "@/db/schema";
import { AnamError, createAvatarVideo, deleteAvatarVideo, getAvatarVideo, type AnamAvatarVideo } from "./anam";
import { FalError, falPoll } from "./fal";
import { FullBodyError, startFullBodyVideo, VIDEO_MODELS, videoProvider, videoUrl } from "./full-body";
import { getOrder, hasLiveVideo } from "./market";
import { copyToBlob } from "./media";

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

/** O estado de um trabalho da fal, no mesmo formato do da Anam; o modelo vem do provedor do pedido. */
async function falOutcome(order: RenderOrder, jobId: string): Promise<ReturnType<typeof renderOutcome>> {
  const job = await falPoll<unknown>(VIDEO_MODELS[videoProvider(order)], jobId.slice(FAL_PREFIX.length));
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
    return { kind: "failed", reason: "O vídeo de corpo inteiro não saiu. Tente de novo." };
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

  const onFal = jobId.startsWith(FAL_PREFIX);
  if (!order.creator.licenseActive || order.creator.consentStatus !== "accepted") {
    await finish({ status: "failed", statusReason: "O criador pausou a licença do avatar." });
    if (!onFal) await deleteAvatarVideo(jobId).catch(() => undefined);
    return;
  }

  const outcome = onFal ? await falOutcome(order, jobId) : renderOutcome(await getAvatarVideo(jobId));
  if (outcome.kind === "wait") return;
  if (outcome.kind === "failed") {
    if (await finish({ status: "failed", statusReason: outcome.reason })) log("render.failed", { orderId, job: jobId });
    return;
  }
  const key = renderSourceKey(orderId, order.videoAttempts);
  // Sem a cópia, tenta de novo na próxima consulta (a Anam guarda o vídeo por 1 dia).
  if (!(await copyToBlob(key, outcome.url))) return;
  if (await finish({ renderSourceKey: key })) {
    log("render.done", { orderId, job: jobId });
    if (!onFal) await deleteAvatarVideo(jobId).catch(() => undefined);
  }
}
