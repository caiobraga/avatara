import crypto from "node:crypto";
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
import { platformFeeBps, QuotaError, takeQuota } from "./guard";
import { createVideo, getVideo, HeyGenError } from "./heygen";
import { copyToBlob } from "./media";
import { splitAmount as splitMoney } from "./money";
import { selfUsePrice } from "./self-use";
import { generateScript } from "./script";

/** Regras do marketplace: criadores, pedidos, Pix, aprovação e vídeo. Só no servidor. */

export { QuotaError };
export const CONSENT_VERSION = "2026-11-28";
const PIX_EXPIRES_IN_SECONDS = 24 * 60 * 60;
/** Intervalo mínimo entre consultas às APIs externas para o mesmo pedido. */
const SYNC_INTERVAL_MS = 10_000;
/** Pedido em "gerando" sem id de vídeo depois disso: a chamada se perdeu. */
const STUCK_GENERATING_MS = 10 * 60_000;

export type OrderView = Order & { creator: Creator };

export function newId(): string {
  return crypto.randomBytes(9).toString("base64url");
}

export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  return "http://localhost:3000";
}

/** Divide o preço: taxa da plataforma e parte do criador, em centavos inteiros. */
export function splitAmount(priceCents: number, feeBps = platformFeeBps()) {
  return splitMoney(priceCents, feeBps);
}

// ---------- criadores ----------

export async function listCreators(niche?: string): Promise<Creator[]> {
  const all = await db
    .select()
    .from(creators)
    .where(eq(creators.licenseActive, true))
    .orderBy(desc(creators.demo), creators.createdAt);
  return niche ? all.filter((c) => c.niches.includes(niche)) : all;
}

export async function listAllCreators(): Promise<Creator[]> {
  return db.select().from(creators).orderBy(desc(creators.demo), creators.name);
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

export async function listProducts(creatorId: string): Promise<Product[]> {
  return db
    .select()
    .from(products)
    .where(and(eq(products.creatorId, creatorId), eq(products.active, true)))
    .orderBy(desc(products.createdAt));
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

export async function createOrder(input: {
  creatorId: string;
  sellerName: string;
  sellerEmail: string;
  marketplace: Marketplace;
  productName: string;
  productUrl: string | null;
  productPriceCents: number | null;
  productDetails: string;
  /** O próprio criador pede (plano reduzido): sem repasse, e o vídeo sai logo após o pagamento. */
  selfUse?: boolean;
}): Promise<string> {
  const creator = await getCreator(input.creatorId);
  if (!creator || !creator.licenseActive) throw new Error("Este avatar não está disponível.");
  const selfUse = input.selfUse === true;
  if (selfUse && creator.consentStatus !== "accepted") {
    throw new Error("Este avatar ainda não tem o consentimento aceito.");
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

/** Antes do pagamento, o vendedor pode pedir outro roteiro. */
export async function regenerateScript(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || order.status !== "awaiting_payment") return;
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
  await db
    .update(orders)
    .set({
      script,
      status: script.bloqueado ? "blocked" : "awaiting_payment",
      statusReason: script.bloqueado ? script.motivo_bloqueio : null,
    })
    .where(and(eq(orders.id, orderId), eq(orders.status, "awaiting_payment")));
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
 * Garante um Pix válido para um pedido que espera pagamento. Duas renderizações
 * ao mesmo tempo não criam dois Pix: a gravação só vale se ninguém gravou antes
 * (compare-and-set em pix_attempts).
 */
export async function ensureOrderPix(orderId: string): Promise<void> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.status !== "awaiting_payment") return;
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
    .where(and(eq(orders.id, order.id), eq(orders.pixAttempts, order.pixAttempts)));
}

/**
 * Pagamento confirmado (webhook, consulta ou simulação). Idempotente. Se vier
 * um valor (webhook), ele precisa bater com o do pedido.
 */
export async function markOrderPaid(orderId: string, paidAmountCents?: number): Promise<boolean> {
  if (paidAmountCents !== undefined) {
    const [o] = await db.select({ amount: orders.amountCents }).from(orders).where(eq(orders.id, orderId));
    if (!o || o.amount !== paidAmountCents) {
      console.error(JSON.stringify({ event: "pix.amount_mismatch", orderId, paidAmountCents }));
      return false;
    }
  }
  const changed = await setStatus(orderId, ["awaiting_payment"], {
    status: "awaiting_creator",
    paidAt: new Date().toISOString(),
  });
  if (changed) {
    const order = await getOrder(orderId);
    // O criador já aprovou o que ele mesmo pediu.
    if (order?.selfUse || order?.creator.autoApprove) await approveOrder(orderId).catch(() => null);
  }
  return changed;
}

/** Marca a consulta e diz se já pode consultar de novo (no máximo a cada 10 s por pedido). */
async function claimSync(orderId: string): Promise<boolean> {
  const now = new Date();
  const cutoff = new Date(now.getTime() - SYNC_INTERVAL_MS).toISOString();
  const res = await db
    .update(orders)
    .set({ lastSyncedAt: now.toISOString() })
    .where(and(eq(orders.id, orderId), or(isNull(orders.lastSyncedAt), lt(orders.lastSyncedAt, cutoff))))
    .returning({ id: orders.id });
  return res.length > 0;
}

/** Consulta o Pix e o vídeo do pedido, com limite de frequência. Usado pela página e pelos webhooks. */
export async function syncOrder(orderId: string, force = false): Promise<void> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || (order.status !== "awaiting_payment" && order.status !== "generating")) return;
  if (!force && !(await claimSync(orderId))) return;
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
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.status !== "awaiting_payment" || !order.pixId) return;
  if (order.devMode === false) throw new AbacatePayError("Simular pagamento só funciona no Modo Teste.");
  await simulatePixPayment(order.pixId);
  await markOrderPaid(orderId);
}

function heygenCallbackUrl(orderId: string): string | null {
  const secret = process.env.HEYGEN_CALLBACK_SECRET;
  const base = appUrl();
  if (!secret || base.startsWith("http://localhost")) return null;
  const t = crypto.createHmac("sha256", secret).update(orderId).digest("hex").slice(0, 32);
  return `${base}/api/webhooks/heygen?o=${encodeURIComponent(orderId)}&t=${t}`;
}

export function verifyHeygenCallback(orderId: string, token: string): boolean {
  const secret = process.env.HEYGEN_CALLBACK_SECRET;
  if (!secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(orderId).digest("hex").slice(0, 32);
  return expected.length === token.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}

/**
 * O criador aprovou o roteiro: pede o vídeo à HeyGen. Também serve para
 * tentar de novo um vídeo que falhou. A chave de idempotência é fixa por
 * tentativa: se a resposta se perder, repetir não paga dois vídeos.
 */
export async function approveOrder(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || !order.script) return;
  if (order.status !== "awaiting_creator" && order.status !== "failed") return;
  // Sem consentimento válido, nenhum vídeo novo é gerado.
  if (order.creator.consentStatus !== "accepted") return;

  const attempt = order.status === "failed" ? order.videoAttempts + 1 : Math.max(order.videoAttempts, 1);
  const moved = await setStatus(orderId, ["awaiting_creator", "failed"], {
    status: "generating",
    statusReason: null,
    heygenVideoId: null,
    videoAttempts: attempt,
    approvedAt: new Date().toISOString(),
  });
  if (!moved) return;

  try {
    await takeQuota("video");
    const c = order.creator;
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
  } catch (err) {
    const reason =
      err instanceof HeyGenError || err instanceof QuotaError
        ? err.message
        : "Não deu para pedir o vídeo agora.";
    console.error(JSON.stringify({ event: "heygen.create_failed", orderId, error: String(err) }));
    await setStatus(orderId, ["generating"], { status: "failed", statusReason: reason });
  }
}

export async function rejectOrder(orderId: string, reason: string): Promise<void> {
  await setStatus(orderId, ["awaiting_creator"], {
    status: "rejected",
    statusReason: reason || "O criador preferiu não divulgar este produto.",
  });
}

/** Consulta a HeyGen; quando o vídeo fica pronto, guarda uma cópia permanente e põe o produto na sala ao vivo. */
async function syncVideo(order: Order): Promise<void> {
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
  if (v.status === "completed" && v.videoUrl) {
    const permanent = await copyToBlob(`videos/${order.id}-v${order.videoAttempts}.mp4`, v.videoUrl);
    const done = await setStatus(order.id, ["generating"], {
      status: "ready",
      videoUrl: permanent ?? v.videoUrl,
      thumbnailUrl: v.thumbnailUrl,
    });
    if (done) await addOrderProductToLiveRoom(order.id);
  } else if (v.status === "failed" || v.status === "cancelled") {
    await setStatus(order.id, ["generating"], {
      status: "failed",
      statusReason: v.failure ?? "A HeyGen não conseguiu gerar o vídeo.",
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
  if (order.videoUrl && !order.videoUrl.includes("heygen")) return order.videoUrl;
  if (!order.heygenVideoId) return order.videoUrl;
  const v = await getVideo(order.heygenVideoId).catch(() => null);
  return v?.videoUrl ?? order.videoUrl;
}

export async function creatorStats(creatorId: string) {
  // Os vídeos que o criador pediu para si não são ganho nem pedido a aprovar.
  const list = (await listOrders({ creatorId })).filter((o) => !o.selfUse);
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
