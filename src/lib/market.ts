/** Regras do marketplace: criadores, pedidos, Pix, aprovação e vídeo. Só no servidor. */

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { db } from "@/db";
import {
  creators,
  orders,
  products,
  type Creator,
  type Marketplace,
  type Order,
  type OrderStatus,
  type Product,
} from "@/db/schema";
import { checkPix, createPix, simulatePixPayment, AbacatePayError } from "./abacatepay";
import { anamConfigured } from "./anam";
import { claudeConfigured } from "./claude";
import { refundQuota, takeQuota } from "./guard";
import { callbackToken, createVideo, getVideo, HeyGenError, HeyGenUncertainError } from "./heygen";
import { newId } from "./ids";
import { copyToBlob, isStoredMedia } from "./media";
import { splitAmount } from "./money";
import { CONSENT_VERSION } from "./consent-check";
import { selfUsePrice } from "./self-use";
import { generateScript } from "./script";

const PIX_EXPIRES_IN_SECONDS = 24 * 60 * 60;
/** Intervalo mínimo entre consultas às APIs externas para o mesmo pedido. */
const SYNC_INTERVAL_MS = 10_000;
/** Pedido em "gerando" sem id de vídeo depois disso: a chamada se perdeu. */
const STUCK_GENERATING_MS = 10 * 60_000;
/** Vídeo ainda "running" na HeyGen depois disso: desistimos e o pedido pode tentar de novo. */
const STUCK_RUNNING_MS = 60 * 60_000;
/** Produtos na vitrine da sala ao vivo: cada um entra no prompt e no enum da ferramenta do Claude. */
const ROOM_PRODUCTS_MAX = 12;

export type OrderView = Order & { creator: Creator };

export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  return "http://localhost:3000";
}

// ---------- criadores ----------

export async function listCreators(): Promise<Creator[]> {
  return db
    .select()
    .from(creators)
    .where(eq(creators.licenseActive, true))
    .orderBy(desc(creators.demo), creators.createdAt);
}

export async function listAllCreators(): Promise<Creator[]> {
  return db.select().from(creators).orderBy(desc(creators.demo), creators.name);
}

/** A sala abre o vídeo realista só quando a Anam, o Claude e o avatar do criador estão prontos. */
export function hasLiveVideo<C extends Pick<Creator, "licenseActive" | "anamAvatarId" | "anamVoiceId">>(
  c: C,
): c is C & { anamAvatarId: string; anamVoiceId: string } {
  return anamConfigured() && claudeConfigured() && Boolean(c.licenseActive && c.anamAvatarId && c.anamVoiceId);
}

/** O avatar tem de onde a HeyGen fazer o vídeo: um avatar dela ou um retrato público (https). */
export function hasVideoSource(c: Pick<Creator, "heygenAvatarId" | "imageUrl">): boolean {
  return Boolean(c.heygenAvatarId) || /^https:\/\//.test(c.imageUrl);
}

export async function getCreator(id: string): Promise<Creator | null> {
  const [c] = await db.select().from(creators).where(eq(creators.id, id));
  return c ?? null;
}

/** O gêmeo digital nasce depois do vídeo (lib/twin.ts), nunca no cadastro. */
type TwinField =
  | "twinStatus"
  | "twinGroupId"
  | "twinLookId"
  | "twinVoiceId"
  | "twinError"
  | "twinConsentUrl"
  | "twinConsentExpiresAt";

/** O @ já está em uso? O @ já chega em minúsculas (createCreatorAction), então o índice único cobre maiúsculas. */
export async function isHandleTaken(handle: string): Promise<boolean> {
  const [c] = await db.select({ id: creators.id }).from(creators).where(eq(creators.handle, handle)).limit(1);
  return Boolean(c);
}

export async function createCreator(
  input: Omit<
    Creator,
    "id" | "createdAt" | "consentAt" | "consentVersion" | "consentStatus" | "licenseActive" | "demo" | TwinField
  >,
): Promise<Creator> {
  // Fica fora da vitrine até o vídeo de consentimento passar (lib/consent.ts).
  const [c] = await db
    .insert(creators)
    .values({
      ...input,
      id: newId(),
      licenseActive: false,
      consentStatus: "pending",
      demo: false,
      consentAt: new Date().toISOString(),
      consentVersion: CONSENT_VERSION,
    })
    .returning();
  return c;
}

export async function updateCreatorSettings(
  id: string,
  patch: Partial<Pick<Creator, "priceCents" | "autoApprove" | "licenseActive" | "blockedCategories">>,
): Promise<void> {
  await db.update(creators).set(patch).where(eq(creators.id, id));
}

/**
 * Vitrine da sala ao vivo (página e /api/chat usam o mesmo conjunto). Só os
 * mais recentes: cada produto aumenta o prompt e a latência de cada turno.
 */
export async function listProducts(creatorId: string): Promise<Product[]> {
  return db
    .select()
    .from(products)
    .where(and(eq(products.creatorId, creatorId), eq(products.active, true)))
    .orderBy(desc(products.createdAt))
    .limit(ROOM_PRODUCTS_MAX);
}

// ---------- pedidos ----------

export async function getOrder(id: string): Promise<OrderView | null> {
  const rows = await db
    .select()
    .from(orders)
    .innerJoin(creators, eq(orders.creatorId, creators.id))
    .where(eq(orders.id, id));
  const r = rows[0];
  return r ? { ...r.orders, creator: r.creators } : null;
}

/** Só o status, sem o JOIN nem o QR em base64: é o que o polling da página precisa. */
export async function getOrderStatus(id: string): Promise<OrderStatus | null> {
  const [o] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, id));
  return o?.status ?? null;
}

export async function listOrders(filter?: { creatorId?: string; ids?: string[] }): Promise<OrderView[]> {
  if (filter?.ids && filter.ids.length === 0) return [];
  const rows = await db
    .select()
    .from(orders)
    .innerJoin(creators, eq(orders.creatorId, creators.id))
    .where(
      filter?.creatorId
        ? eq(orders.creatorId, filter.creatorId)
        : filter?.ids
          ? inArray(orders.id, filter.ids)
          : undefined,
    )
    .orderBy(desc(orders.createdAt));
  return rows.map((r) => ({ ...r.orders, creator: r.creators }));
}

/** O avatar saiu da vitrine (licença pausada ou criador inexistente). A mensagem é para a tela. */
export class UnavailableError extends Error {}

export async function createOrder(input: {
  creatorId: string;
  sellerName: string;
  marketplace: Marketplace;
  productName: string;
  productUrl: string | null;
  productPriceCents: number | null;
  productDetails: string;
  /** O próprio criador pede (plano reduzido): sem repasse, e o vídeo sai logo após o pagamento. */
  selfUse?: boolean;
}): Promise<string> {
  const creator = await getCreator(input.creatorId);
  if (!creator || !creator.licenseActive) throw new UnavailableError("Este avatar não está disponível.");
  const selfUse = input.selfUse === true;
  if (selfUse && creator.consentStatus !== "accepted") {
    throw new UnavailableError("Este avatar ainda não tem o consentimento aceito.");
  }
  // Antes do roteiro (pago no Claude): sem fonte de vídeo, nenhum pedido daria certo.
  if (!hasVideoSource(creator)) {
    throw new UnavailableError("Este avatar ainda não pode gerar vídeos. Tente de novo mais tarde.");
  }

  const script = await generateScript({ creator, ...input }, () => takeQuota("script"));
  const amountCents = selfUse ? selfUsePrice(creator.priceCents) : creator.priceCents;
  // No uso próprio, tudo fica com a plataforma: o criador não paga um repasse a si mesmo.
  const { platformFeeCents, creatorShareCents } = selfUse
    ? { platformFeeCents: amountCents, creatorShareCents: 0 }
    : splitAmount(amountCents);

  const id = newId();
  await db.insert(orders).values({
    id,
    ...input,
    script,
    status: script.bloqueado ? "blocked" : "awaiting_payment",
    statusReason: script.bloqueado ? script.motivo_bloqueio : null,
    selfUse,
    amountCents,
    platformFeeCents,
    creatorShareCents,
  });
  if (!script.bloqueado) {
    // Sem Pix agora (ex.: chave ausente), a página do pedido tenta de novo.
    await ensureOrderPix(id).catch((err) =>
      console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
    );
  }
  return id;
}

/** O roteiro novo foi barrado na revisão; o anterior continua valendo. A mensagem é para a tela. */
export class ScriptRejectedError extends Error {}

/**
 * Antes do pagamento, o vendedor pode pedir outro roteiro. Um roteiro novo
 * barrado na revisão não é gravado: o pedido já tem um Pix que pode ser pago, e
 * levá-lo a "blocked" faria esse pagamento se perder.
 */
export async function regenerateScript(orderId: string): Promise<boolean> {
  const order = await getOrder(orderId);
  if (!order || order.status !== "awaiting_payment") return false;
  // Licença pausada: o Pix não é renovado, e um roteiro novo seria pago à toa.
  if (!order.creator.licenseActive) throw new UnavailableError("Este avatar foi pausado pelo criador.");
  const script = await generateScript(
    {
      creator: order.creator,
      marketplace: order.marketplace,
      productName: order.productName,
      productPriceCents: order.productPriceCents,
      productDetails: order.productDetails,
      productUrl: order.productUrl,
    },
    () => takeQuota("script"),
  );
  if (script.bloqueado) {
    throw new ScriptRejectedError("O novo roteiro foi barrado na revisão. Mantivemos o anterior, que continua valendo.");
  }
  const res = await db
    .update(orders)
    .set({ script })
    .where(and(eq(orders.id, orderId), eq(orders.status, "awaiting_payment")))
    .returning({ id: orders.id });
  return res.length > 0;
}

async function setStatus(
  orderId: string,
  from: OrderStatus[],
  patch: Partial<Order> & { status: OrderStatus },
): Promise<boolean> {
  const res = await db
    .update(orders)
    .set(patch)
    .where(and(eq(orders.id, orderId), inArray(orders.status, from)))
    .returning({ id: orders.id });
  return res.length > 0;
}

/**
 * Garante um Pix válido para um pedido que espera pagamento. Se duas
 * renderizações correrem juntas, as duas podem criar um Pix, mas só a primeira
 * gravação vale (compare-and-set em pix_attempts); a outra cobrança fica sem uso
 * e expira.
 */
export async function ensureOrderPix(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || order.status !== "awaiting_payment") return;
  // Licença pausada: não renova o Pix; ninguém pode fazer este vídeo.
  if (!order.creator.licenseActive) return;
  const valid =
    order.pixId &&
    order.pixExpiresAt &&
    new Date(order.pixExpiresAt).getTime() > Date.now() + 60_000;
  if (valid) return;
  if (order.pixId) {
    const old = await checkPix(order.pixId).catch(() => null);
    if (old?.status === "PAID") {
      await markOrderPaid(order.id);
      return;
    }
  }
  const attempt = order.pixAttempts + 1;
  const pix = await createPix({
    amountCents: order.amountCents,
    description: `Avatara: vídeo de ${order.productName}`,
    expiresInSeconds: PIX_EXPIRES_IN_SECONDS,
    externalId: `${order.id}-${attempt}`,
    chargeId: order.id,
  });
  await db
    .update(orders)
    .set({
      pixId: pix.id,
      pixBrCode: pix.brCode,
      pixQrImage: pix.brCodeBase64,
      pixExpiresAt: pix.expiresAt,
      pixAttempts: attempt,
      devMode: pix.devMode,
    })
    .where(
      and(
        eq(orders.id, order.id),
        eq(orders.status, "awaiting_payment"),
        eq(orders.pixAttempts, order.pixAttempts),
      ),
    );
}

/**
 * Pagamento confirmado (webhook, consulta ou simulação). Idempotente. Se vier
 * um valor (webhook), ele precisa bater com o do pedido. Com autoaprovação, o
 * pedido do vídeo segue em segundo plano: quem confirmou o Pix não espera a HeyGen.
 */
export async function markOrderPaid(orderId: string, paidAmountCents?: number): Promise<boolean> {
  if (paidAmountCents !== undefined) {
    const [o] = await db.select({ amount: orders.amountCents }).from(orders).where(eq(orders.id, orderId));
    if (!o) {
      console.error(JSON.stringify({ event: "pix.order_not_found", orderId }));
      return false;
    }
    if (o.amount !== paidAmountCents) {
      console.error(JSON.stringify({ event: "pix.amount_mismatch", orderId, paidAmountCents }));
      return false;
    }
  }
  const changed = await setStatus(orderId, ["awaiting_payment"], {
    status: "awaiting_creator",
    paidAt: new Date().toISOString(),
  });
  if (!changed) {
    // Pago, mas o pedido não estava esperando pagamento: nunca deixe isso sumir sem rastro.
    const [o] = await db.select({ status: orders.status }).from(orders).where(eq(orders.id, orderId));
    if (o?.status === "blocked" || o?.status === "rejected") {
      console.error(JSON.stringify({ event: "pix.paid_not_applied", orderId, status: o.status }));
    }
    return false;
  }
  const order = await getOrder(orderId);
  if (order && !order.creator.licenseActive) {
    // O criador pausou o avatar depois do Pix: ninguém faz o vídeo, o valor volta ao vendedor.
    await db
      .update(orders)
      .set({ statusReason: "Pago, mas o criador pausou o avatar. Vamos devolver o valor." })
      .where(and(eq(orders.id, orderId), eq(orders.status, "awaiting_creator")));
    console.error(JSON.stringify({ event: "pix.paid_license_paused", orderId }));
    return true;
  }
  // O criador já aprovou o que ele mesmo pediu.
  if (order?.selfUse || order?.creator.autoApprove) {
    const work = approveOrder(orderId).catch((err) =>
      console.error(JSON.stringify({ event: "order.auto_approve_failed", orderId, error: String(err) })),
    );
    getCloudflareContext().ctx.waitUntil(work);
  }
  return true;
}

/**
 * Webhook da AbacatePay: acha o pedido dono do Pix (pelo chargeId que mandamos
 * no metadata ou, sem ele, pelo id do Pix) e o marca como pago.
 */
export async function markPixPaid(input: {
  pixId: string;
  chargeId?: string;
  amountCents?: number;
}): Promise<{ matched: boolean; changed: boolean }> {
  let orderId = input.chargeId;
  if (!orderId) {
    const [o] = await db.select({ id: orders.id }).from(orders).where(eq(orders.pixId, input.pixId));
    orderId = o?.id;
  }
  if (!orderId) return { matched: false, changed: false };
  return { matched: true, changed: await markOrderPaid(orderId, input.amountCents) };
}

/** Marca a consulta e diz se já pode consultar de novo (no máximo uma vez a cada `intervalMs` por pedido). */
async function claimSync(orderId: string, intervalMs: number): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - intervalMs).toISOString();
  const res = await db
    .update(orders)
    .set({ lastSyncedAt: now.toISOString() })
    .where(and(eq(orders.id, orderId), or(isNull(orders.lastSyncedAt), lt(orders.lastSyncedAt, cutoff))))
    .returning({ id: orders.id });
  return res.length > 0;
}

/**
 * Consulta o Pix e o vídeo do pedido, com limite de frequência (`minIntervalMs`;
 * 0 consulta na hora). Usado pela página do pedido, pelo botão "Já paguei" e
 * pelo webhook da HeyGen.
 */
export async function syncOrder(orderId: string, minIntervalMs = SYNC_INTERVAL_MS): Promise<void> {
  const [order] = await db
    .select({
      id: orders.id,
      status: orders.status,
      pixId: orders.pixId,
      heygenVideoId: orders.heygenVideoId,
      approvedAt: orders.approvedAt,
      videoAttempts: orders.videoAttempts,
    })
    .from(orders)
    .where(eq(orders.id, orderId));
  if (!order || (order.status !== "awaiting_payment" && order.status !== "generating")) return;
  if (minIntervalMs > 0 && !(await claimSync(orderId, minIntervalMs))) return;
  if (order.status === "awaiting_payment" && order.pixId) {
    const remote = await checkPix(order.pixId);
    if (remote.status === "PAID") await markOrderPaid(orderId);
  } else if (order.status === "generating") {
    await syncVideo(order);
  }
}

/** Modo Teste da AbacatePay: finge que o vendedor pagou. */
export async function simulateOrderPayment(orderId: string): Promise<void> {
  await ensureOrderPix(orderId);
  const order = await getOrder(orderId);
  if (!order || order.status !== "awaiting_payment" || !order.pixId) return;
  if (!order.creator.licenseActive) throw new UnavailableError("Este avatar foi pausado pelo criador.");
  if (order.devMode === false) throw new AbacatePayError("Simular pagamento só funciona no Modo Teste.");
  await simulatePixPayment(order.pixId);
  await markOrderPaid(orderId);
}

function heygenCallbackUrl(orderId: string): string | null {
  const secret = process.env.HEYGEN_CALLBACK_SECRET;
  const base = appUrl();
  if (!secret || base.startsWith("http://localhost")) return null;
  const t = callbackToken(orderId, secret);
  return `${base}/api/webhooks/heygen?o=${encodeURIComponent(orderId)}&t=${t}`;
}

/**
 * O criador aprovou o roteiro: pede o vídeo à HeyGen. Também serve para
 * tentar de novo um vídeo que falhou. A chave de idempotência só muda quando a
 * HeyGen recusou o pedido ou o vídeo falhou nela; depois de um timeout, erro de
 * rede ou pedido perdido, repetir reaproveita a chave e não paga dois vídeos.
 * `ipKey` é quem paga a cota de vídeo: a aprovação manual passa quem clicou; a
 * autoaprovação (webhook ou waitUntil) não tem o IP do vendedor e passa null.
 * Devolve "started" quando o vídeo foi pedido, "unchanged" quando nada mudou e
 * `{ failed }` com o motivo quando o pedido foi para "failed" (ou, sem foto e voz
 * para o vídeo, ficou como estava). Sem cota de vídeo, lança QuotaError e o
 * pedido fica como estava.
 */
export async function approveOrder(
  orderId: string,
  ipKey: string | null = null,
): Promise<"started" | "unchanged" | { failed: string }> {
  const order = await getOrder(orderId);
  if (!order || !order.script) return "unchanged";
  // Licença pausada: nem a autoaprovação nem o "Tentar de novo" usam o rosto do criador.
  if (!order.creator.licenseActive) return "unchanged";
  // Sem consentimento válido, nenhum vídeo novo é gerado.
  if (order.creator.consentStatus !== "accepted") return "unchanged";
  if (order.status !== "awaiting_creator" && order.status !== "failed") return "unchanged";

  // "failed" por demora (STUCK_RUNNING_MS) mantém o heygenVideoId sem a HeyGen ter
  // confirmado a falha: confira o vídeo antigo antes de pedir (e pagar) outro.
  if (order.status === "failed" && order.heygenVideoId) {
    const prev = await getVideo(order.heygenVideoId).catch(() => null);
    if (prev && prev.state !== "failed") {
      // O vídeo antigo ainda existe na HeyGen: volta a esperar por ele, sem chave nova nem cota.
      const back = await setStatus(orderId, ["failed"], {
        status: "generating",
        statusReason: null,
        approvedAt: new Date().toISOString(),
      });
      return back ? "started" : "unchanged";
    }
  }

  // Sem avatar da HeyGen, o vídeo sai do retrato com uma voz: sem voz ou sem retrato
  // público, nenhuma tentativa daria certo. Responde sem gastar cota nem mudar o pedido.
  const c = order.creator;
  if (!c.heygenAvatarId && (!c.heygenVoiceId || !hasVideoSource(c))) {
    return { failed: "Este avatar ainda não tem foto e voz para gerar vídeos." };
  }

  // Cota antes de mudar o pedido: sem cota, o QuotaError sobe, o pedido fica onde
  // estava e a tela mostra o limite. Com ipKey null (autoaprovação) só o teto
  // global vale; na aprovação manual cobra de quem clicou.
  await takeQuota("video", ipKey);

  // Com heygenVideoId em "failed", a HeyGen confirmou state "failed" (syncVideo, ou
  // a conferência acima): só então o attempt sobe e a chave de idempotência muda.
  const attempt =
    order.status === "failed" && order.heygenVideoId
      ? order.videoAttempts + 1
      : Math.max(order.videoAttempts, 1);
  const moved = await setStatus(orderId, ["awaiting_creator", "failed"], {
    status: "generating",
    statusReason: null,
    heygenVideoId: null,
    videoAttempts: attempt,
    approvedAt: new Date().toISOString(),
  });
  if (!moved) {
    await refundQuota("video", ipKey).catch(() => {});
    return "unchanged";
  }

  try {
    const videoId = await createVideo({
      source: c.heygenAvatarId
        ? { kind: "avatar", avatarId: c.heygenAvatarId }
        : { kind: "image", imageUrl: c.imageUrl },
      voiceId: c.heygenVoiceId,
      script: order.script.fala,
      title: `${c.handle} · ${order.productName}`,
      idempotencyKey: `${order.id}-v${attempt}`,
      callbackUrl: heygenCallbackUrl(order.id),
      callbackId: order.id,
    });
    await db.update(orders).set({ heygenVideoId: videoId }).where(eq(orders.id, orderId));
    return "started";
  } catch (err) {
    const reason = err instanceof HeyGenError ? err.message : "Não deu para pedir o vídeo agora.";
    console.error(JSON.stringify({ event: "heygen.create_failed", orderId, error: String(err) }));
    // A HeyGen respondeu com uma recusa: nenhum vídeo foi criado. A cota volta e a
    // próxima tentativa usa chave nova (a HeyGen pode guardar o erro para a chave).
    // Em timeout, rede ou 5xx (HeyGenUncertainError) o vídeo pode existir: mesma
    // chave, sem devolver a cota.
    const refused = err instanceof HeyGenError && !(err instanceof HeyGenUncertainError);
    if (refused) await refundQuota("video", ipKey).catch(() => {});
    await setStatus(orderId, ["generating"], {
      status: "failed",
      statusReason: reason,
      ...(refused ? { videoAttempts: attempt + 1 } : {}),
    });
    return { failed: reason };
  }
}

export async function rejectOrder(orderId: string, reason: string): Promise<boolean> {
  return setStatus(orderId, ["awaiting_creator"], {
    status: "rejected",
    statusReason: reason || "O criador preferiu não divulgar este produto.",
  });
}

/** Consulta a HeyGen; quando o vídeo fica pronto, guarda uma cópia permanente e põe o produto na sala ao vivo. */
async function syncVideo(
  order: Pick<Order, "id" | "heygenVideoId" | "approvedAt" | "videoAttempts">,
): Promise<void> {
  if (!order.heygenVideoId) {
    const since = order.approvedAt ? Date.now() - new Date(order.approvedAt).getTime() : Infinity;
    if (since > STUCK_GENERATING_MS) {
      await setStatus(order.id, ["generating"], {
        status: "failed",
        statusReason: "O pedido do vídeo se perdeu. Tente de novo.",
      });
    }
    return;
  }
  const v = await getVideo(order.heygenVideoId);
  if (v.state === "completed" && v.videoUrl) {
    // O link da HeyGen expira: o vídeo e a capa ganham uma cópia permanente.
    const base = `videos/${order.id}-v${order.videoAttempts}`;
    const [permanent, thumb] = await Promise.all([
      copyToBlob(`${base}.mp4`, v.videoUrl),
      v.thumbnailUrl ? copyToBlob(`${base}.jpg`, v.thumbnailUrl) : null,
    ]);
    const done = await setStatus(order.id, ["generating"], {
      status: "ready",
      videoUrl: permanent ?? v.videoUrl,
      thumbnailUrl: thumb ?? v.thumbnailUrl,
    });
    if (done) await addOrderProductToLiveRoom(order.id);
  } else if (v.state === "failed") {
    await setStatus(order.id, ["generating"], {
      status: "failed",
      statusReason: v.failure ?? "A HeyGen não conseguiu gerar o vídeo.",
    });
  } else if (
    v.state === "running" &&
    order.approvedAt &&
    Date.now() - new Date(order.approvedAt).getTime() > STUCK_RUNNING_MS
  ) {
    await setStatus(order.id, ["generating"], {
      status: "failed",
      statusReason: "O vídeo demorou demais na HeyGen. Tente de novo.",
    });
  }
}

/** O produto de um pedido entregue entra na vitrine da sala ao vivo do avatar. */
async function addOrderProductToLiveRoom(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order) return;
  await db
    .insert(products)
    .values({
      id: `order-${order.id}`,
      creatorId: order.creatorId,
      name: order.productName,
      priceCents: order.productPriceCents ?? 0,
      marketplace: order.marketplace,
      url: order.productUrl,
      details: order.productDetails,
      sellerName: order.sellerName,
      orderId: order.id,
    })
    .onConflictDoNothing();
}

/** URL do vídeo para tocar: a cópia permanente, ou um link novo da HeyGen (o dela expira). */
export async function playableVideoUrl(order: Order): Promise<string | null> {
  if (order.videoUrl && isStoredMedia(order.videoUrl)) return order.videoUrl;
  if (!order.heygenVideoId) return order.videoUrl;
  const v = await getVideo(order.heygenVideoId).catch(() => null);
  return v?.videoUrl ?? order.videoUrl;
}

/** Ganhos e pendências do criador, calculados da lista de pedidos dele (sem ir ao banco). */
export function creatorStats(all: OrderView[]) {
  // Os vídeos que o criador pediu para si não são ganho nem pedido a aprovar.
  const list = all.filter((o) => !o.selfUse);
  const sum = (xs: OrderView[]) => xs.reduce((s, o) => s + o.creatorShareCents, 0);
  const earned = list.filter((o) => o.status === "ready");
  const pending = list.filter((o) => o.status === "awaiting_creator" || o.status === "generating");
  return {
    earnedCents: sum(earned),
    earnedCount: earned.length,
    pendingCents: sum(pending),
    pendingCount: pending.length,
    awaitingApproval: list.filter((o) => o.status === "awaiting_creator").length,
  };
}
