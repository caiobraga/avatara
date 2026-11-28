import crypto from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  creators,
  orders,
  usage,
  type Creator,
  type Marketplace,
  type Order,
  type OrderStatus,
} from "@/db/schema";
import { checkPix, createPix, simulatePixPayment, AbacatePayError } from "./abacatepay";
import { todayISO } from "./dates";
import { splitAmount as splitMoney } from "./money";
import { createVideo, getVideo, HeyGenError } from "./heygen";
import { generateScript } from "./script";

/** Regras do marketplace: criadores, pedidos, Pix, aprovação e vídeo. Só no servidor. */

export const CONSENT_VERSION = "2026-11-28";
/** Taxa da plataforma em pontos-base (2000 = 20%). */
export const PLATFORM_FEE_BPS = Number(process.env.PLATFORM_FEE_BPS ?? 2000);
const PIX_EXPIRES_IN_SECONDS = 24 * 60 * 60;

export type OrderView = Order & { creator: Creator };

export function newId(): string {
  return crypto.randomBytes(9).toString("base64url");
}

export function appUrl(): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  return "http://localhost:3000";
}

/** Divide o preço: taxa da plataforma e parte do criador, em centavos inteiros. */
export function splitAmount(priceCents: number, feeBps = PLATFORM_FEE_BPS) {
  return splitMoney(priceCents, feeBps);
}

export class QuotaError extends Error {}

/** Teto diário por tipo de chamada paga, para a demo pública não virar custo sem fim. */
export async function takeQuota(kind: "script" | "video", limit: number): Promise<void> {
  const key = `${kind}:${todayISO()}`;
  const [row] = await db
    .insert(usage)
    .values({ key, count: 1 })
    .onConflictDoUpdate({ target: usage.key, set: { count: sql`${usage.count} + 1` } })
    .returning();
  if (row.count > limit) {
    throw new QuotaError(
      kind === "script"
        ? "A demo atingiu o limite de roteiros de hoje."
        : "A demo atingiu o limite de vídeos de hoje.",
    );
  }
}

// ---------- criadores ----------

export async function listCreators(niche?: string): Promise<Creator[]> {
  const all = await db
    .select()
    .from(creators)
    .where(eq(creators.licenseActive, true))
    .orderBy(desc(creators.createdAt));
  return niche ? all.filter((c) => c.niches.includes(niche)) : all;
}

export async function listAllCreators(): Promise<Creator[]> {
  return db.select().from(creators).orderBy(creators.name);
}

export async function getCreator(id: string): Promise<Creator | null> {
  const [c] = await db.select().from(creators).where(eq(creators.id, id));
  return c ?? null;
}

export async function createCreator(
  input: Omit<Creator, "id" | "createdAt" | "consentAt" | "consentVersion" | "licenseActive">,
): Promise<Creator> {
  const [c] = await db
    .insert(creators)
    .values({
      ...input,
      id: newId(),
      licenseActive: true,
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
  const rows = await db
    .select()
    .from(orders)
    .innerJoin(creators, eq(orders.creatorId, creators.id))
    .where(
      filter?.creatorId
        ? eq(orders.creatorId, filter.creatorId)
        : filter?.ids
          ? inArray(orders.id, filter.ids.length ? filter.ids : ["-"])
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
}): Promise<string> {
  const creator = await getCreator(input.creatorId);
  if (!creator || !creator.licenseActive) throw new Error("Este avatar não está disponível.");

  await takeQuota("script", Number(process.env.SCRIPT_DAILY_LIMIT ?? 100));
  const script = await generateScript({ creator, ...input });
  const { platformFeeCents, creatorShareCents } = splitAmount(creator.priceCents);

  const id = newId();
  await db.insert(orders).values({
    id,
    ...input,
    script,
    status: script.bloqueado ? "blocked" : "awaiting_payment",
    statusReason: script.bloqueado ? script.motivo_bloqueio : null,
    amountCents: creator.priceCents,
    platformFeeCents,
    creatorShareCents,
  });
  if (!script.bloqueado) {
    // Sem Pix agora (ex.: chave ausente), a página do pedido tenta de novo.
    await ensureOrderPix(id).catch(() => null);
  }
  return id;
}

/** Antes do pagamento, o vendedor pode pedir outro roteiro. */
export async function regenerateScript(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || order.status !== "awaiting_payment") return;
  await takeQuota("script", Number(process.env.SCRIPT_DAILY_LIMIT ?? 100));
  const script = await generateScript({
    creator: order.creator,
    marketplace: order.marketplace,
    productName: order.productName,
    productPriceCents: order.productPriceCents,
    productDetails: order.productDetails,
    productUrl: order.productUrl,
  });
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

/** Garante um Pix válido para um pedido que espera pagamento. */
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
    .where(eq(orders.id, order.id));
}

/** Pagamento confirmado (webhook, consulta ou simulação). Idempotente. */
export async function markOrderPaid(orderId: string): Promise<boolean> {
  const changed = await setStatus(orderId, ["awaiting_payment"], {
    status: "awaiting_creator",
    paidAt: new Date().toISOString(),
  });
  if (changed) {
    const order = await getOrder(orderId);
    if (order?.creator.autoApprove) await approveOrder(orderId).catch(() => null);
  }
  return changed;
}

export async function syncOrderPayment(orderId: string): Promise<void> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.status !== "awaiting_payment" || !order.pixId) return;
  const remote = await checkPix(order.pixId);
  if (remote.status === "PAID") await markOrderPaid(orderId);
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

/**
 * O criador aprovou o roteiro: pede o vídeo à HeyGen. Também serve para
 * tentar de novo um vídeo que falhou.
 */
export async function approveOrder(orderId: string): Promise<void> {
  const order = await getOrder(orderId);
  if (!order || !order.script) return;
  if (order.status !== "awaiting_creator" && order.status !== "failed") return;

  const moved = await setStatus(orderId, ["awaiting_creator", "failed"], {
    status: "generating",
    statusReason: null,
    approvedAt: order.approvedAt ?? new Date().toISOString(),
  });
  if (!moved) return;

  try {
    await takeQuota("video", Number(process.env.VIDEO_DAILY_LIMIT ?? 20));
    const c = order.creator;
    const videoId = await createVideo({
      source: c.heygenAvatarId
        ? { kind: "avatar", avatarId: c.heygenAvatarId }
        : { kind: "image", imageUrl: c.imageUrl },
      voiceId: c.heygenVoiceId,
      script: order.script.fala,
      title: `${c.handle} · ${order.productName}`,
      idempotencyKey: `${order.id}-${Date.now()}`,
    });
    await db.update(orders).set({ heygenVideoId: videoId }).where(eq(orders.id, orderId));
  } catch (err) {
    const reason =
      err instanceof HeyGenError || err instanceof QuotaError
        ? err.message
        : "Não deu para pedir o vídeo agora.";
    await setStatus(orderId, ["generating"], { status: "failed", statusReason: reason });
  }
}

export async function rejectOrder(orderId: string, reason: string): Promise<void> {
  await setStatus(orderId, ["awaiting_creator"], {
    status: "rejected",
    statusReason: reason || "O criador preferiu não divulgar este produto.",
  });
}

/** Consulta a HeyGen e grava o vídeo quando ficar pronto. */
export async function syncVideo(orderId: string): Promise<void> {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.status !== "generating" || !order.heygenVideoId) return;
  const v = await getVideo(order.heygenVideoId);
  if (v.status === "completed" && v.videoUrl) {
    await setStatus(orderId, ["generating"], {
      status: "ready",
      videoUrl: v.videoUrl,
      thumbnailUrl: v.thumbnailUrl,
    });
  } else if (v.status === "failed" || v.status === "cancelled") {
    await setStatus(orderId, ["generating"], {
      status: "failed",
      statusReason: v.failure ?? "A HeyGen não conseguiu gerar o vídeo.",
    });
  }
}

/** Busca de novo o link do vídeo: o link da HeyGen é temporário. */
export async function freshVideoUrl(order: Order): Promise<string | null> {
  if (!order.heygenVideoId) return order.videoUrl;
  const v = await getVideo(order.heygenVideoId).catch(() => null);
  return v?.videoUrl ?? order.videoUrl;
}

export async function creatorStats(creatorId: string) {
  const list = await listOrders({ creatorId });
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
