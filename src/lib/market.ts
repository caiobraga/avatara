/** Regras do marketplace: criadores, pedidos, Pix, aprovação e vídeo. Só no servidor. */

import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, gte, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  creators,
  orders,
  products,
  type AvatarProvider,
  type Creator,
  type Marketplace,
  type Order,
  type OrderStatus,
  type Product,
  type Script,
} from "@/db/schema";
import {
  checkPix,
  checkoutExternalId,
  createCheckout,
  createPix,
  createProduct,
  getCheckout,
  orderIdFromCheckout,
  simulatePixPayment,
  AbacatePayError,
} from "./abacatepay";
import { refundQuota, takeQuota } from "./guard";
import { newId } from "./ids";
import { blobExists, deleteBlobs, isStoredMedia, putBlob } from "./media";
import type { FullBodyProvider } from "./full-body";
import { CONSENT_VERSION } from "./consent-check";
import { FREE_SELF_MINUTES_PER_MONTH, formatMinutes, quote, videoMinutes, type LiveMinutes } from "./pricing";
import { checkImage } from "./image-file";
import { availableProviders, creatorProviders, hasLiveVideo, isProvider, PROVIDERS, providerMinuteCents } from "./providers";
import { generateScript } from "./script";
import { AI_DISCLOSURE } from "./script-schema";

const PIX_EXPIRES_IN_SECONDS = 24 * 60 * 60;
/** Intervalo mínimo entre consultas à AbacatePay para o mesmo pedido. */
const SYNC_INTERVAL_MS = 10_000;
/** Produtos na vitrine da sala ao vivo: cada um entra no prompt e no enum da ferramenta do Claude. */
/** Produtos de uma vitrine (a sala do criador ou uma live). */
export const ROOM_PRODUCTS_MAX = 12;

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

/**
 * O avatar realista da Anam está pronto (lib/providers.ts). A sala ao vivo abre o
 * vídeo com ele, e os vídeos de rosto e ombros são gravados com ele. O Claude é
 * só para as perguntas.
 */
export { hasLiveVideo };

export async function getCreator(id: string): Promise<Creator | null> {
  const [c] = await db.select().from(creators).where(eq(creators.id, id));
  return c ?? null;
}

/** O @ já está em uso? O @ já chega em minúsculas (createCreatorAction), então o índice único cobre maiúsculas. */
export async function isHandleTaken(handle: string): Promise<boolean> {
  const [c] = await db.select({ id: creators.id }).from(creators).where(eq(creators.handle, handle)).limit(1);
  return Boolean(c);
}

export async function createCreator(
  input: Omit<
    Creator,
    "id" | "createdAt" | "consentAt" | "consentVersion" | "consentStatus" | "licenseActive" | "demo" | "bodyPhotoKey" | "avatarProviders" | "lookJobId" | "lookPreviewUrl" | "coverImageUrl" | "anamStockVoiceId" | "falVoiceId" | "voicePreviewUrl" | "voiceClonedAt" | "videoPhotoKey"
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
  patch: Partial<
    Pick<Creator, "licenseMinuteCents" | "autoApprove" | "licenseActive" | "blockedCategories" | "avatarProviders">
  >,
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

/**
 * Vitrine de uma live paga: os produtos que a loja trouxe (digitados ou do
 * TikTok Shop). Ficam inativos na sala pública do criador: só esta live os usa.
 */
export async function listLiveProducts(orderId: string): Promise<Product[]> {
  return db
    .select()
    .from(products)
    .where(eq(products.orderId, orderId))
    .orderBy(desc(products.createdAt))
    .limit(ROOM_PRODUCTS_MAX);
}

/**
 * O que o avatar conhece numa live: os produtos dela, ou a vitrine do criador
 * quando a loja não trouxe nenhum. A tela e o chat usam esta mesma lista.
 */
export async function liveShowcase(order: Pick<Order, "id" | "creatorId">): Promise<Product[]> {
  const own = await listLiveProducts(order.id);
  return own.length ? own : listProducts(order.creatorId);
}

/**
 * A loja ainda pode mudar os produtos da live? Só até o criador aprovar, porque
 * ele aprova a live com estes produtos. No uso próprio, o criador muda quando quiser.
 */
export function liveProductsOpen(order: Pick<Order, "selfUse" | "status">): boolean {
  if (order.status === "awaiting_payment" || order.status === "awaiting_creator") return true;
  return order.selfUse && order.status === "ready";
}

/** Foto de um produto da live: até 8 MB, JPEG, PNG ou WebP. */
export const LIVE_PRODUCT_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

/** Guarda a foto de um produto da live no R2; devolve a chave, ou o erro para a tela. */
export async function storeLiveProductPhoto(productId: string, file: Blob): Promise<{ key: string } | { error: string }> {
  const image = await checkImage(file, LIVE_PRODUCT_PHOTO_MAX_BYTES);
  if (!image.ok) return { error: image.error };
  const key = `live-products/${productId}-${newId()}.${image.ext}`;
  return (await putBlob(key, file, image.type)) ? { key } : { error: "Não dá para guardar fotos agora. Tente sem a foto." };
}

/** Até ROOM_PRODUCTS_MAX produtos por live (a vitrine da sala). */
export async function addLiveProduct(
  order: Pick<Order, "id" | "creatorId" | "marketplace" | "sellerName">,
  p: { name: string; priceCents: number; details: string; photo?: Blob | null },
): Promise<void> {
  const current = await listLiveProducts(order.id);
  if (current.length >= ROOM_PRODUCTS_MAX) throw new UnavailableError(`A live já tem ${ROOM_PRODUCTS_MAX} produtos.`);
  const id = newId();
  let imageKey: string | null = null;
  if (p.photo) {
    const stored = await storeLiveProductPhoto(id, p.photo);
    if ("error" in stored) throw new UnavailableError(stored.error);
    imageKey = stored.key;
  }
  await db.insert(products).values({
    id,
    imageKey,
    creatorId: order.creatorId,
    name: p.name,
    priceCents: p.priceCents,
    marketplace: order.marketplace,
    url: null,
    details: p.details,
    sellerName: order.sellerName,
    orderId: order.id,
    active: false,
  });
}

/** Tira um produto da live (digitado ou do TikTok Shop) e apaga a foto dele. */
export async function removeLiveProduct(orderId: string, productId: string): Promise<void> {
  const [gone] = await db
    .delete(products)
    .where(and(eq(products.id, productId), eq(products.orderId, orderId)))
    .returning({ imageKey: products.imageKey });
  if (!gone) throw new UnavailableError("Este produto já saiu da live.");
  await deleteBlobs([gone.imageKey]);
}

/** Troca a foto de um produto da live. A foto antiga sai do R2 depois que a nova ficou gravada. */
export async function setLiveProductPhoto(orderId: string, productId: string, photo: Blob): Promise<void> {
  const [current] = await db
    .select({ imageKey: products.imageKey })
    .from(products)
    .where(and(eq(products.id, productId), eq(products.orderId, orderId)))
    .limit(1);
  if (!current) throw new UnavailableError("Este produto já saiu da live.");
  const stored = await storeLiveProductPhoto(productId, photo);
  if ("error" in stored) throw new UnavailableError(stored.error);
  await db.update(products).set({ imageKey: stored.key }).where(eq(products.id, productId));
  await deleteBlobs([current.imageKey]);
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
  return (await getOrderStep(id))?.status ?? null;
}

/** O status e a etapa dentro dele (orderStep): é o que o polling da página compara. */
export async function getOrderStep(
  id: string,
): Promise<{ status: OrderStatus; step: OrderStep } | null> {
  const [o] = await db
    .select({
      status: orders.status,
      job: orders.renderJobId,
      source: orders.renderSourceKey,
      sceneJob: orders.sceneJobId,
      scene: orders.sceneImageUrl,
    })
    .from(orders)
    .where(eq(orders.id, id));
  if (!o) return null;
  return { status: o.status, step: orderStep(o) };
}

/**
 * A etapa dentro do status: em "gerando", "render" (a Anam ou o OmniHuman
 * renderizam), "finish" (falta o selo) ou "record" (o navegador grava); esperando
 * o criador num corpo inteiro, "scene" (a cena está sendo montada) ou "scene-ready".
 */
export type OrderStep = "render" | "finish" | "record" | "scene" | "scene-ready" | null;

export function orderStep(o: {
  status: OrderStatus;
  job: string | null;
  source: string | null;
  sceneJob: string | null;
  scene: string | null;
}): OrderStep {
  if (o.status === "generating") return o.source ? "finish" : o.job ? "render" : "record";
  if (o.status === "awaiting_creator" && (o.sceneJob || o.scene)) return o.scene ? "scene-ready" : "scene";
  return null;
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
  /** O próprio criador pede: paga só o minuto de plataforma, e o vídeo sai logo após o pagamento. */
  selfUse?: boolean;
  /** Quem grava (lib/providers.ts): um dos provedores que o criador liberou e que está pronto. */
  provider: AvatarProvider;
  /** A foto do produto: obrigatória no corpo inteiro (lib/full-body.ts), ignorada no resto. */
  productImage?: Blob | null;
  /** A empresa deste navegador (lib/company.ts), dona do pedido; null sem empresa. */
  companyId?: string | null;
}): Promise<string> {
  const { provider, companyId, ...fields } = input;
  let { productImage } = input;
  const creator = await getCreator(input.creatorId);
  if (!creator || !creator.licenseActive) throw new UnavailableError("Este avatar não está disponível.");
  const selfUse = input.selfUse === true;
  // Um avatar de demonstração não tem criador de verdade: ninguém paga o preço reduzido nele.
  if (selfUse && creator.demo) throw new UnavailableError("Avatares de demonstração não têm uso próprio.");
  if (selfUse && creator.consentStatus !== "accepted") {
    throw new UnavailableError("Este avatar ainda não tem o consentimento aceito.");
  }
  // Antes do roteiro (pago no Claude): sem o provedor pronto, nenhum vídeo seria gravado.
  if (!creatorProviders(creator).includes(provider)) {
    throw new UnavailableError("Este avatar não oferece esse tipo de vídeo. Escolha outro.");
  }
  const format = PROVIDERS[provider].format;
  if (!availableProviders(creator).includes(provider)) {
    throw new UnavailableError(
      format === "full_body"
        ? "Este avatar ainda não faz vídeos de corpo inteiro. Escolha outro tipo de vídeo."
        : "Este avatar ainda não pode gravar vídeos. Tente de novo mais tarde.",
    );
  }

  const fullBody = format === "full_body";
  if (fullBody) {
    const { PRODUCT_IMAGE_MAX_BYTES } = await import("./full-body");
    if (!productImage || productImage.size === 0) {
      throw new UnavailableError("Para o vídeo de corpo inteiro, mande uma foto do produto.");
    }
    // Pelo conteúdo do arquivo, não pelo tipo que o navegador diz (como no catálogo da empresa).
    const checked = await checkImage(productImage, PRODUCT_IMAGE_MAX_BYTES);
    if (!checked.ok) throw new UnavailableError(checked.error);
    productImage = new Blob([await productImage.arrayBuffer()], { type: checked.type });
  }

  const script = await generateScript({ creator, ...fields }, () => takeQuota("script"));
  // Cobrança por minuto: a duração da fala, arredondada para cima. No uso próprio,
  // só o minuto de plataforma: o criador não paga licença nem repasse a si mesmo.
  const price = quote({
    minutes: videoMinutes(script.fala),
    licenseMinuteCents: creator.licenseMinuteCents,
    selfUse,
    minuteCents: providerMinuteCents(provider),
    freeMinutesLeft: selfUse ? await freeMinutesLeft(creator.id) : 0,
  });

  const id = newId();
  // A foto do produto: só a loja e a fal a veem (vai à fal como data URI).
  const productImageKey =
    fullBody && productImage
      ? await putBlob(`products/${id}.${productImage.type.split("/")[1]}`, productImage, productImage.type)
      : null;
  if (fullBody && !productImageKey) throw new UnavailableError("O armazenamento de fotos não está configurado.");
  await db.insert(orders).values({
    id,
    kind: "video",
    ...fields,
    format,
    provider,
    productImageKey,
    companyId: companyId ?? null,
    script,
    status: script.bloqueado ? "blocked" : "awaiting_payment",
    statusReason: script.bloqueado ? script.motivo_bloqueio : null,
    selfUse,
    billedMinutes: price.minutes,
    freeMinutes: price.freeMinutes,
    amountCents: price.amountCents,
    platformFeeCents: price.platformFeeCents,
    creatorShareCents: price.creatorShareCents,
  });
  if (!script.bloqueado) {
    // Sem Pix agora (ex.: chave ausente), a página do pedido tenta de novo.
    await ensureOrderPix(id).catch((err) =>
      console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
    );
  }
  return id;
}

/**
 * Minutos grátis que o criador ainda tem neste mês (UTC) nos vídeos de si mesmo.
 * Um pedido cancelado, recusado, barrado ou que falhou devolve os minutos dele.
 */
export async function freeMinutesLeft(creatorId: string): Promise<number> {
  const monthStart = `${new Date().toISOString().slice(0, 7)}-01`;
  const [row] = await db
    .select({ used: sql<number>`coalesce(sum(${orders.freeMinutes}), 0)` })
    .from(orders)
    .where(
      and(
        eq(orders.creatorId, creatorId),
        eq(orders.selfUse, true),
        gte(orders.createdAt, monthStart),
        notInArray(orders.status, ["cancelled", "rejected", "blocked", "failed"]),
      ),
    );
  return Math.max(0, FREE_SELF_MINUTES_PER_MONTH - Number(row?.used ?? 0));
}

/** A fala nova de um vídeo refeito: de 3 a 600 palavras (cerca de 4 minutos). */
export const SPEECH_EDIT_MIN_WORDS = 3;
export const SPEECH_EDIT_MAX_WORDS = 600;

/** Dá para refazer este vídeo com outra fala? Só o vídeo pronto que o criador pediu para si. */
export function canEditSpeech(o: Pick<Order, "kind" | "status" | "selfUse" | "format" | "script">): boolean {
  return o.kind === "video" && o.status === "ready" && o.selfUse && o.format === "head" && Boolean(o.script);
}

/**
 * "Mudar a fala": um pedido novo, igual ao vídeo pronto, com a fala que o criador
 * escreveu. Sem o Claude (o texto é dele, sobre o próprio rosto) e sem aprovação;
 * paga só os minutos da fala nova. O vídeo antigo fica como está.
 */
export async function createSpeechEdit(fromOrderId: string, fala: string): Promise<string> {
  const from = await getOrder(fromOrderId);
  if (!from || !canEditSpeech(from) || !from.script) throw new UnavailableError("Este vídeo não pode ser refeito.");
  const creator = from.creator;
  if (!creator.licenseActive || creator.consentStatus !== "accepted") {
    throw new UnavailableError("O seu avatar não está ativo agora.");
  }
  const text = fala.replace(/\s+/g, " ").trim();
  const words = text ? text.split(" ").length : 0;
  if (words < SPEECH_EDIT_MIN_WORDS) throw new UnavailableError("Escreva o que o avatar vai falar.");
  if (words > SPEECH_EDIT_MAX_WORDS) {
    throw new UnavailableError(`A fala passa de ${SPEECH_EDIT_MAX_WORDS} palavras (uns 4 minutos). Encurte o texto.`);
  }
  const provider = isProvider(from.provider) ? from.provider : "anam";
  if (!availableProviders(creator).includes(provider)) {
    throw new UnavailableError("O seu avatar não pode gravar vídeos agora. Tente de novo mais tarde.");
  }
  const script: Script = {
    ...from.script,
    gancho: text.match(/^[^.!?]*[.!?]?/)?.[0].trim() || text,
    fala: text,
    alertas: [],
  };
  const price = quote({
    minutes: videoMinutes(text),
    licenseMinuteCents: creator.licenseMinuteCents,
    selfUse: true,
    minuteCents: providerMinuteCents(provider),
    freeMinutesLeft: await freeMinutesLeft(creator.id),
  });
  const id = newId();
  await db.insert(orders).values({
    id,
    kind: "video",
    creatorId: from.creatorId,
    sellerName: from.sellerName,
    marketplace: from.marketplace,
    productName: from.productName,
    productUrl: from.productUrl,
    productPriceCents: from.productPriceCents,
    productDetails: from.productDetails,
    format: from.format,
    provider,
    productImageKey: null,
    companyId: from.companyId,
    script,
    status: "awaiting_payment",
    statusReason: null,
    selfUse: true,
    billedMinutes: price.minutes,
    freeMinutes: price.freeMinutes,
    amountCents: price.amountCents,
    platformFeeCents: price.platformFeeCents,
    creatorShareCents: price.creatorShareCents,
  });
  await ensureOrderPix(id).catch((err) =>
    console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
  );
  return id;
}

/**
 * Vídeo próprio (lib/own-video.ts): o vídeo que o criador gravou, com a boca
 * sincronizada à fala nova. Os arquivos já estão no R2 (rota de envio, com o
 * começo de chave deste criador). Só no uso próprio: sem roteiro da IA nem
 * aprovação; paga o minuto do provedor "sync" pelos minutos da fala.
 */
export async function createOwnVideoOrder(input: {
  creatorId: string;
  videoKey: string;
  /** O WAV para clonar a voz; null usa a voz padrão do avatar. */
  audioKey: string | null;
  fala: string;
  productName: string;
}): Promise<string> {
  const { ownVideoPrefix, ownVideoReady, ownVideoStockVoice } = await import("./own-video");
  const creator = await getCreator(input.creatorId);
  if (!creator || creator.demo || !ownVideoReady(creator)) throw new UnavailableError("O seu avatar não pode fazer este vídeo agora.");
  const prefix = ownVideoPrefix(creator.id);
  const keys = [input.videoKey, input.audioKey].filter((k): k is string => k !== null);
  if (keys.some((k) => !k.startsWith(prefix))) throw new UnavailableError("Mande o vídeo de novo.");
  if (!(await Promise.all(keys.map(blobExists))).every(Boolean)) throw new UnavailableError("O vídeo não chegou. Mande de novo.");
  if (!input.audioKey && !ownVideoStockVoice(creator)) {
    throw new UnavailableError("Sem a sua voz no vídeo, não há voz para este avatar. Mande um vídeo com você falando.");
  }
  const text = input.fala.replace(/\s+/g, " ").trim();
  const words = text ? text.split(" ").length : 0;
  if (words < SPEECH_EDIT_MIN_WORDS) throw new UnavailableError("Escreva o que você vai falar no vídeo.");
  if (words > SPEECH_EDIT_MAX_WORDS) {
    throw new UnavailableError(`A fala passa de ${SPEECH_EDIT_MAX_WORDS} palavras (uns 4 minutos). Encurte o texto.`);
  }
  const productName = input.productName.replace(/\s+/g, " ").trim().slice(0, 120) || "Vídeo próprio";
  const script: Script = {
    categoria: "vídeo próprio",
    bloqueado: false,
    motivo_bloqueio: null,
    gancho: text.match(/^[^.!?]*[.!?]?/)?.[0].trim() || text,
    fala: text,
    legenda: AI_DISCLOSURE,
    hashtags: [],
    alertas: [],
  };
  const price = quote({
    minutes: videoMinutes(text),
    licenseMinuteCents: 0,
    selfUse: true,
    minuteCents: providerMinuteCents("sync"),
    freeMinutesLeft: await freeMinutesLeft(creator.id),
  });
  const id = newId();
  await db.insert(orders).values({
    id,
    kind: "video",
    creatorId: creator.id,
    sellerName: creator.name,
    marketplace: "outro",
    productName,
    productUrl: null,
    productPriceCents: null,
    productDetails: "Vídeo gravado pelo criador, com a fala nova.",
    format: "own_video",
    provider: "sync",
    productImageKey: null,
    sourceVideoKey: input.videoKey,
    sourceAudioKey: input.audioKey,
    companyId: null,
    script,
    status: "awaiting_payment",
    statusReason: null,
    selfUse: true,
    billedMinutes: price.minutes,
    freeMinutes: price.freeMinutes,
    amountCents: price.amountCents,
    platformFeeCents: price.platformFeeCents,
    creatorShareCents: price.creatorShareCents,
  });
  await ensureOrderPix(id).catch((err) =>
    console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
  );
  return id;
}

/** "Com o meu avatar": até 59 s (o teto do OmniHuman e do Kling num vídeo). */
export const AVATAR_VOICE_MAX_SECONDS = 59;

/**
 * "Com o meu avatar" (uso próprio): o avatar fala o áudio de uma gravação do
 * criador, com a boca em sincronia (OmniHuman ou Kling na fal, a partir do
 * retrato). O áudio (WAV, tirado da gravação no navegador) já está no R2. Paga por
 * Pix por minuto, como "Pedir um vídeo para mim"; aprova sozinho depois do Pix.
 */
export async function createAvatarVoiceOrder(input: {
  recordingId: string;
  audioKey: string;
  seconds: number;
  provider: FullBodyProvider;
}): Promise<string> {
  const { ownVideoPrefix, ownVideoReady } = await import("./own-video");
  const { getRecording } = await import("./recordings");
  const rec = await getRecording(input.recordingId);
  const creator = rec ? await getCreator(rec.creatorId) : null;
  if (!rec || !creator || creator.demo || !ownVideoReady(creator)) {
    throw new UnavailableError("O seu avatar não pode fazer este vídeo agora.");
  }
  if (!isStoredMedia(creator.imageUrl)) throw new UnavailableError("O seu avatar ainda não tem o retrato pronto.");
  if (!input.audioKey.startsWith(ownVideoPrefix(creator.id)) || !(await blobExists(input.audioKey))) {
    throw new UnavailableError("O áudio não chegou. Tente de novo.");
  }
  const seconds = Math.round(input.seconds);
  if (!(seconds >= 2)) throw new UnavailableError("A gravação é curta demais.");
  if (seconds > AVATAR_VOICE_MAX_SECONDS) {
    throw new UnavailableError(`Com o avatar, vai até ${AVATAR_VOICE_MAX_SECONDS} segundos. Corte a gravação no editor e salve.`);
  }
  const script: Script = {
    categoria: "gravação com o avatar",
    bloqueado: false,
    motivo_bloqueio: null,
    gancho: rec.title,
    fala: "",
    legenda: AI_DISCLOSURE,
    hashtags: [],
    alertas: [],
  };
  const price = quote({
    minutes: Math.max(1, Math.ceil(seconds / 60)),
    licenseMinuteCents: 0,
    selfUse: true,
    minuteCents: providerMinuteCents(input.provider),
    freeMinutesLeft: await freeMinutesLeft(creator.id),
  });
  const id = newId();
  await db.insert(orders).values({
    id,
    kind: "video",
    creatorId: creator.id,
    sellerName: creator.name,
    marketplace: "outro",
    productName: rec.title.slice(0, 120),
    productUrl: null,
    productPriceCents: null,
    productDetails: "Gravação do criador, falada pelo avatar dele.",
    format: "avatar_voice",
    provider: input.provider,
    productImageKey: null,
    sourceVideoKey: null,
    sourceAudioKey: input.audioKey,
    sourceRecordingId: rec.id,
    sourceSeconds: seconds,
    companyId: null,
    script,
    status: "awaiting_payment",
    statusReason: null,
    selfUse: true,
    billedMinutes: price.minutes,
    freeMinutes: price.freeMinutes,
    amountCents: price.amountCents,
    platformFeeCents: price.platformFeeCents,
    creatorShareCents: price.creatorShareCents,
  });
  await ensureOrderPix(id).catch((err) =>
    console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
  );
  return id;
}

/** Pacotes de "Gravar ao vivo com o meu avatar", em minutos. */
export const LIVE_RECORD_PACKS = [1, 3, 5] as const;

/**
 * Minutos para gravar ao vivo com o avatar: o criador fala e o avatar mexe a boca
 * com a voz dele, na hora (Anam, áudio direto). Uso próprio: sai dos minutos
 * grátis do mês e, depois, do Pix com o minuto de plataforma da Anam. Pago, vira
 * "ready" e os minutos são medidos como os da live (lib/live.ts).
 */
export async function createLiveRecordOrder(input: { creatorId: string; minutes: number }): Promise<string> {
  const creator = await getCreator(input.creatorId);
  if (!creator || creator.demo || !creator.licenseActive || creator.consentStatus !== "accepted") {
    throw new UnavailableError("O seu avatar não está ativo agora.");
  }
  if (!hasLiveVideo(creator)) throw new UnavailableError("O seu avatar ainda não tem o rosto realista ao vivo.");
  if (!(LIVE_RECORD_PACKS as readonly number[]).includes(input.minutes)) throw new UnavailableError("Escolha um pacote.");
  const price = quote({
    minutes: input.minutes,
    licenseMinuteCents: 0,
    selfUse: true,
    minuteCents: providerMinuteCents("anam"),
    freeMinutesLeft: await freeMinutesLeft(creator.id),
  });
  const id = newId();
  await db.insert(orders).values({
    id,
    kind: "video",
    creatorId: creator.id,
    sellerName: creator.name,
    marketplace: "outro",
    productName: `Gravar ao vivo · ${formatMinutes(price.minutes)}`,
    productUrl: null,
    productPriceCents: null,
    productDetails: "Minutos para gravar ao vivo com o próprio avatar.",
    format: "live_record",
    provider: "anam",
    productImageKey: null,
    companyId: null,
    script: null,
    status: "awaiting_payment",
    statusReason: null,
    selfUse: true,
    billedMinutes: price.minutes,
    freeMinutes: price.freeMinutes,
    amountCents: price.amountCents,
    platformFeeCents: price.platformFeeCents,
    creatorShareCents: price.creatorShareCents,
  });
  await ensureOrderPix(id).catch((err) =>
    console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
  );
  return id;
}

/**
 * Um pacote de minutos ao vivo com o avatar: a loja (ou o próprio criador, no uso
 * próprio) paga os minutos por Pix e, depois da aprovação do criador, abre a live
 * no site ou leva pelo OBS a uma plataforma de live (lib/live.ts). Sem roteiro: o avatar responde
 * ao vivo só com os fatos dos produtos da live.
 */
export async function createLiveOrder(input: {
  creatorId: string;
  sellerName: string;
  marketplace: Marketplace;
  minutes: LiveMinutes;
  productDetails: string;
  selfUse?: boolean;
  /** A empresa deste navegador (lib/company.ts), dona da live; null sem empresa. */
  companyId?: string | null;
}): Promise<string> {
  const creator = await getCreator(input.creatorId);
  if (!creator || !creator.licenseActive) throw new UnavailableError("Este avatar não está disponível.");
  const selfUse = input.selfUse === true;
  if (creator.consentStatus !== "accepted") {
    throw new UnavailableError("Este avatar ainda não tem o consentimento aceito.");
  }
  // A live é sempre da Anam: o criador que desligou a Anam não faz live.
  if (!hasLiveVideo(creator) || !creatorProviders(creator).includes("anam")) {
    throw new UnavailableError("Este avatar ainda não pode fazer lives. Tente de novo mais tarde.");
  }
  const price = quote({ minutes: input.minutes, licenseMinuteCents: creator.licenseMinuteCents, selfUse });
  const id = newId();
  await db.insert(orders).values({
    id,
    kind: "live",
    companyId: input.companyId ?? null,
    creatorId: creator.id,
    sellerName: input.sellerName,
    marketplace: input.marketplace,
    productName: `Live de ${formatMinutes(price.minutes)}`,
    productUrl: null,
    productPriceCents: null,
    productDetails: input.productDetails,
    script: null,
    status: "awaiting_payment",
    selfUse,
    billedMinutes: price.minutes,
    freeMinutes: price.freeMinutes,
    amountCents: price.amountCents,
    platformFeeCents: price.platformFeeCents,
    creatorShareCents: price.creatorShareCents,
  });
  await ensureOrderPix(id).catch((err) =>
    console.error(JSON.stringify({ event: "pix.create_failed", orderId: id, error: String(err) })),
  );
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
  if (!order || order.status !== "awaiting_payment" || order.kind !== "video") return false;
  // Vídeo próprio e "Com o meu avatar": a fala é do criador, não há roteiro da IA para refazer.
  if (order.format === "own_video" || order.format === "avatar_voice" || order.format === "live_record") return false;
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
  // O Pix já tem o valor dos minutos do roteiro anterior: um roteiro mais longo seria um minuto de graça.
  if (videoMinutes(script.fala) > order.billedMinutes) {
    throw new ScriptRejectedError(
      `O novo roteiro passou de ${formatMinutes(order.billedMinutes)} de fala. Mantivemos o anterior, que continua valendo.`,
    );
  }
  const res = await db
    .update(orders)
    .set({ script })
    .where(and(eq(orders.id, orderId), eq(orders.status, "awaiting_payment")))
    .returning({ id: orders.id });
  return res.length > 0;
}

export async function setStatus(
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
  // Todo nos minutos grátis: não há Pix; o pedido segue como pago.
  if (order.amountCents === 0) {
    await markOrderPaid(order.id, 0);
    return;
  }
  const valid =
    order.pixId &&
    order.pixExpiresAt &&
    new Date(order.pixExpiresAt).getTime() > Date.now() + 60_000;
  if (valid) return;
  if (order.pixId) {
    const old = await checkPix(order.pixId).catch(() => null);
    if (old?.status === "PAID") {
      await markOrderPaid(order.id, undefined, order.pixId);
      return;
    }
  }
  const attempt = order.pixAttempts + 1;
  const pix = await createPix({
    amountCents: order.amountCents,
    description:
      order.kind === "live"
        ? `Avatara: ${order.productName} com ${order.creator.name}`
        : `Avatara: vídeo de ${order.productName}`,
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
 * "Pagar com cartão ou boleto": o checkout da AbacatePay do pedido, com o valor
 * de agora. Reaproveita o checkout aberto se o valor não mudou; senão cria o
 * produto (o checkout só cobra produtos) e o checkout. Devolve o endereço da
 * página de pagamento. O Pix do pedido continua valendo junto.
 */
export async function ensureOrderCheckout(orderId: string): Promise<string> {
  const order = await getOrder(orderId);
  if (!order || order.status !== "awaiting_payment") throw new UnavailableError("Este pedido não espera mais pagamento.");
  if (!order.creator.licenseActive) throw new UnavailableError("Este avatar foi pausado pelo criador.");
  if (order.amountCents < 100) throw new UnavailableError("Este valor é pago só por Pix.");
  if (order.checkoutId && order.checkoutUrl && order.checkoutAmountCents === order.amountCents) return order.checkoutUrl;
  const name =
    order.kind === "live" ? `Avatara: ${order.productName} com ${order.creator.name}` : `Avatara: vídeo de ${order.productName}`;
  const product = await createProduct({
    externalId: `${order.id}-${order.amountCents}-${newId()}`,
    name,
    priceCents: order.amountCents,
  });
  const checkout = await createCheckout({
    productId: product.id,
    externalId: checkoutExternalId(order.id, order.amountCents),
    amountCents: order.amountCents,
    returnUrl: `${appUrl()}/pedidos/${encodeURIComponent(order.id)}`,
    chargeId: order.id,
  });
  // O checkout é do valor que o pedido tem agora: uma edição no meio não o grava.
  const res = await db
    .update(orders)
    .set({
      checkoutId: checkout.id,
      checkoutUrl: checkout.url,
      checkoutAmountCents: order.amountCents,
      ...(order.devMode == null ? { devMode: checkout.devMode } : {}),
    })
    .where(and(eq(orders.id, order.id), eq(orders.status, "awaiting_payment"), eq(orders.amountCents, order.amountCents)))
    .returning({ id: orders.id });
  if (res.length === 0) throw new UnavailableError("O pedido mudou. Recarregue a página.");
  return checkout.url;
}

/**
 * Um Pix pago que não vale para o pedido: o pedido foi cancelado, bloqueado ou
 * recusado, ou o Pix (ou o valor) é de antes de uma edição. A AbacatePay não
 * cancela um Pix, então isso acontece. Nunca some sem rastro: fica no log e num
 * aviso na página do pedido, para devolver o valor à mão.
 */
async function paidNotApplied(orderId: string, paidAmountCents?: number, pixId?: string, checkoutId?: string): Promise<void> {
  const [o] = await db
    .select({
      status: orders.status,
      amount: orders.amountCents,
      pixId: orders.pixId,
      checkoutId: orders.checkoutId,
      checkoutAmount: orders.checkoutAmountCents,
    })
    .from(orders)
    .where(eq(orders.id, orderId));
  if (!o) {
    console.error(JSON.stringify({ event: "pix.order_not_found", orderId }));
    return;
  }
  const stale =
    o.status === "awaiting_payment" &&
    ((paidAmountCents !== undefined && o.amount !== paidAmountCents) ||
      (pixId !== undefined && o.pixId !== pixId) ||
      (checkoutId !== undefined && (o.checkoutId !== checkoutId || o.checkoutAmount !== o.amount)));
  const closed = o.status === "blocked" || o.status === "rejected" || o.status === "cancelled";
  if (!stale && !closed) return; // já estava pago: o webhook e a consulta chegam os dois
  console.error(
    JSON.stringify({
      event: stale ? "pix.amount_mismatch" : "pix.paid_not_applied",
      via: checkoutId ? "checkout" : "pix",
      orderId,
      status: o.status,
      paidAmountCents,
    }),
  );
  const reason = checkoutId
    ? stale
      ? "Recebemos um pagamento no cartão ou boleto de antes da edição deste pedido. Vamos devolver esse valor; o pedido segue esperando o pagamento novo."
      : "Recebemos um pagamento no cartão ou boleto depois que o pedido foi encerrado. Vamos devolver o valor."
    : stale
      ? "Recebemos o pagamento de um Pix antigo deste pedido (de antes da edição). Vamos devolver esse valor; o pedido segue esperando o Pix novo."
      : "Recebemos um Pix depois que o pedido foi encerrado. Vamos devolver o valor.";
  // A recusa já guarda o motivo do criador ali: não o apague.
  if (o.status === "rejected") return;
  await db.update(orders).set({ statusReason: reason }).where(and(eq(orders.id, orderId), eq(orders.status, o.status)));
}

/**
 * Pagamento confirmado (webhook, consulta ou simulação). Idempotente. Se vier
 * um valor (webhook), ele precisa bater com o do pedido; se vier o Pix, ele
 * precisa ser o Pix atual do pedido; se vier o checkout, ele precisa ser o
 * checkout atual, aberto com o valor de agora. As condições vão no próprio UPDATE:
 * uma edição do pedido (preço e Pix novos, lib/order-edit.ts) que corra junto
 * nunca deixa um Pix antigo pagar o pedido com o valor novo. Com autoaprovação,
 * o pedido vai direto para a gravação, em segundo plano.
 */
export async function markOrderPaid(
  orderId: string,
  paidAmountCents?: number,
  pixId?: string,
  checkoutId?: string,
): Promise<boolean> {
  const where = [eq(orders.id, orderId), eq(orders.status, "awaiting_payment")];
  if (paidAmountCents !== undefined) where.push(eq(orders.amountCents, paidAmountCents));
  if (pixId) where.push(eq(orders.pixId, pixId));
  if (checkoutId) where.push(eq(orders.checkoutId, checkoutId), eq(orders.checkoutAmountCents, orders.amountCents));
  const res = await db
    .update(orders)
    .set({ status: "awaiting_creator", paidAt: new Date().toISOString() })
    .where(and(...where))
    .returning({ id: orders.id });
  if (res.length === 0) {
    await paidNotApplied(orderId, paidAmountCents, pixId, checkoutId);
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
  // Corpo inteiro: a cena com o produto na mão começa agora, e o criador sempre a
  // aprova junto com o roteiro (o modelo de imagem pode mexer no rosto).
  if (order?.format === "full_body") {
    const { startScene } = await import("./full-body");
    const work = startScene(order).catch((err) =>
      console.error(JSON.stringify({ event: "full_body.scene_start_failed", orderId, error: String(err) })),
    );
    getCloudflareContext().ctx.waitUntil(work);
    return true;
  }
  // O criador já aprovou o que ele mesmo pediu (nunca num demo, que não tem criador de
  // verdade). A pré-aprovação vale para roteiros revisados: uma live não tem roteiro,
  // então espera o criador.
  if ((order?.selfUse && !order.creator.demo) || (order?.creator.autoApprove && order.kind !== "live")) {
    const work = approveOrder(orderId).catch((err) =>
      console.error(JSON.stringify({ event: "order.auto_approve_failed", orderId, error: String(err) })),
    );
    getCloudflareContext().ctx.waitUntil(work);
  }
  return true;
}

/**
 * Webhook da AbacatePay: acha o pedido dono do Pix (pelo chargeId que mandamos
 * no metadata ou, sem ele, pelo id do Pix) e o marca como pago. O valor pago
 * sempre vem e precisa bater com o do pedido.
 */
export async function markPixPaid(input: {
  pixId: string;
  chargeId?: string;
  amountCents: number;
}): Promise<{ matched: boolean; changed: boolean }> {
  let orderId = input.chargeId;
  if (!orderId) {
    const [o] = await db.select({ id: orders.id }).from(orders).where(eq(orders.pixId, input.pixId));
    orderId = o?.id;
  }
  if (!orderId) return { matched: false, changed: false };
  return { matched: true, changed: await markOrderPaid(orderId, input.amountCents, input.pixId) };
}

/**
 * Webhook `checkout.completed`: acha o pedido pelo chargeId do metadata, pelo
 * externalId (o pedido e o valor) ou pelo id do checkout, e o marca como pago.
 * O valor pago precisa bater com o do pedido, e o checkout precisa ser o atual.
 */
export async function markCheckoutPaid(input: {
  checkoutId: string;
  chargeId?: string;
  externalId?: string | null;
  amountCents: number;
}): Promise<{ matched: boolean; changed: boolean }> {
  let orderId = input.chargeId ?? orderIdFromCheckout(input.externalId);
  if (!orderId) {
    const [o] = await db.select({ id: orders.id }).from(orders).where(eq(orders.checkoutId, input.checkoutId));
    orderId = o?.id ?? null;
  }
  if (!orderId) return { matched: false, changed: false };
  return { matched: true, changed: await markOrderPaid(orderId, input.amountCents, undefined, input.checkoutId) };
}

/** O checkout do pedido já foi pago? Uma consulta que falha conta como não pago. */
export async function checkoutPaid(checkoutId: string | null): Promise<boolean> {
  if (!checkoutId) return false;
  const remote = await getCheckout(checkoutId).catch(() => null);
  return remote?.status === "PAID";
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
 * Consulta o Pix (e o checkout, se houver) do pedido, com limite de frequência (`minIntervalMs`; 0
 * consulta na hora). Usado pela página do pedido e pelo botão "Já paguei".
 */
export async function syncOrder(orderId: string, minIntervalMs = SYNC_INTERVAL_MS): Promise<void> {
  const [order] = await db
    .select({
      status: orders.status,
      pixId: orders.pixId,
      checkoutId: orders.checkoutId,
      renderJobId: orders.renderJobId,
      sceneJobId: orders.sceneJobId,
      sceneImageUrl: orders.sceneImageUrl,
    })
    .from(orders)
    .where(eq(orders.id, orderId));
  if (order?.status === "awaiting_creator" && order.sceneJobId && !order.sceneImageUrl) {
    if (minIntervalMs > 0 && !(await claimSync(orderId, minIntervalMs))) return;
    const { syncScene } = await import("./full-body");
    return syncScene(orderId, order.sceneJobId);
  }
  if (order?.status === "generating" && order.renderJobId) {
    if (minIntervalMs > 0 && !(await claimSync(orderId, minIntervalMs))) return;
    const { syncRender } = await import("./render");
    return syncRender(orderId);
  }
  if (!order || order.status !== "awaiting_payment" || (!order.pixId && !order.checkoutId)) return;
  if (minIntervalMs > 0 && !(await claimSync(orderId, minIntervalMs))) return;
  if (order.pixId) {
    const remote = await checkPix(order.pixId);
    if (remote.status === "PAID") {
      await markOrderPaid(orderId, undefined, order.pixId);
      return;
    }
  }
  if (order.checkoutId && (await checkoutPaid(order.checkoutId))) {
    await markOrderPaid(orderId, undefined, undefined, order.checkoutId);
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
  await markOrderPaid(orderId, undefined, order.pixId);
}

/**
 * O criador aprovou o roteiro (ou alguém pediu "Tentar de novo" depois de uma
 * falha): o pedido vai para "gerando", e a Anam renderiza o vídeo (lib/render.ts);
 * se ela recusar, o avatar grava o vídeo na página do pedido (lib/recording.ts). `ipKey` é quem paga a cota de vídeo: a aprovação
 * manual passa quem clicou; a autoaprovação (webhook ou waitUntil) não tem o IP
 * do vendedor e passa null. Devolve "started" quando o pedido foi para a
 * gravação, "unchanged" quando nada mudou e `{ failed }` quando o avatar não
 * pode gravar (o pedido fica como estava). Sem cota de vídeo, lança QuotaError
 * e o pedido fica como estava.
 */
export async function approveOrder(
  orderId: string,
  ipKey: string | null = null,
): Promise<"started" | "unchanged" | { failed: string }> {
  const order = await getOrder(orderId);
  if (!order) return "unchanged";
  // Licença pausada: nem a autoaprovação nem o "Tentar de novo" usam o rosto do criador.
  if (!order.creator.licenseActive) return "unchanged";
  // Sem consentimento válido, nenhum vídeo nem live novos.
  if (order.creator.consentStatus !== "accepted") return "unchanged";
  if (order.kind === "live" || order.format === "live_record") {
    // A live não grava nada agora: a aprovação libera os minutos, medidos quando a sessão abre.
    if (order.status !== "awaiting_creator") return "unchanged";
    const moved = await setStatus(orderId, ["awaiting_creator"], {
      status: "ready",
      statusReason: null,
      approvedAt: new Date().toISOString(),
    });
    return moved ? "started" : "unchanged";
  }
  if (!order.script) return "unchanged";
  if (order.status !== "awaiting_creator" && order.status !== "failed") return "unchanged";
  // Sem o avatar realista, nenhuma gravação daria certo: responde sem gastar cota nem mudar o pedido.
  const fullBody = order.format === "full_body";
  // O vídeo próprio sincroniza a boca do vídeo do criador na fal (lib/own-video.ts), sem a Anam.
  const ownVideo = order.format === "own_video";
  if (ownVideo && !order.sourceVideoKey) return { failed: "O vídeo que você mandou não está mais aqui. Faça um pedido novo." };
  // "Com o meu avatar": o áudio da gravação anima o retrato na fal, sem a Anam.
  const avatarVoice = order.format === "avatar_voice";
  if (avatarVoice && !order.sourceAudioKey) return { failed: "O áudio da gravação não está mais aqui. Faça um pedido novo." };
  // O corpo inteiro anima a cena na fal (OmniHuman ou Kling), sem a Anam.
  if (!fullBody && !ownVideo && !avatarVoice && !hasLiveVideo(order.creator)) {
    return { failed: "Este avatar ainda não tem o rosto realista para gravar vídeos." };
  }
  // Corpo inteiro: o criador aprova o roteiro e a cena com o produto na mão juntos.
  if (fullBody && !order.sceneImageUrl) return { failed: "A cena com o produto na mão ainda não está pronta." };
  // Cena antiga em PNG acima de 5 MB: o OmniHuman recusa, e "Tentar de novo" falharia
  // sempre. Volta para a aprovação e monta outra cena (agora em JPEG) para o criador aprovar.
  const scenes = fullBody ? await import("./full-body") : null;
  if (scenes && (await scenes.sceneTooBig(order.sceneImageUrl))) {
    const back = await setStatus(orderId, ["awaiting_creator", "failed"], {
      status: "awaiting_creator",
      sceneImageUrl: null,
      sceneJobId: null,
      statusReason: "A foto da cena estava grande demais para o vídeo. Montamos outra: aprove a foto nova.",
    });
    if (back) {
      const { startScene } = scenes;
      const fresh = await getOrder(orderId);
      if (fresh) {
        await startScene(fresh, ipKey).catch((err) =>
          console.error(JSON.stringify({ event: "full_body.rescene_failed", orderId, error: String(err) })),
        );
      }
    }
    return { failed: "A foto da cena estava grande demais para o vídeo. Estamos montando outra: aprove a foto nova quando ela aparecer." };
  }

  // Cota antes de mudar o pedido: sem cota, o QuotaError sobe, o pedido fica onde
  // estava e a tela mostra o limite. Com ipKey null (autoaprovação) só o teto
  // global vale; na aprovação manual cobra de quem clicou.
  const quotaKind = fullBody || ownVideo || avatarVoice ? "fullBody" : "video";
  await takeQuota(quotaKind, ipKey);
  const moved = await setStatus(orderId, ["awaiting_creator", "failed"], {
    status: "generating",
    statusReason: null,
    videoAttempts: order.videoAttempts + 1,
    recordingStartedAt: null,
    recordingTokenHash: null,
    recordingClaims: 0,
    renderJobId: null,
    renderSourceKey: null,
    approvedAt: new Date().toISOString(),
  });
  if (!moved) {
    await refundQuota(quotaKind, ipKey).catch(() => {});
    return "unchanged";
  }
  // A Anam (ou, no corpo inteiro, o modelo do provedor na fal) renderiza o vídeo; se a Anam recusar,
  // o navegador grava (lib/recording.ts).
  // Import dinâmico: lib/render usa este módulo.
  const { startRender } = await import("./render");
  await startRender(orderId);
  return "started";
}

export async function rejectOrder(orderId: string, reason: string): Promise<boolean> {
  return setStatus(orderId, ["awaiting_creator"], {
    status: "rejected",
    statusReason: reason || "O criador preferiu não divulgar este produto.",
  });
}

/** O produto de um pedido entregue entra na vitrine da sala ao vivo do avatar. */
export async function addOrderProductToLiveRoom(orderId: string): Promise<void> {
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

/** Ganhos e pendências do criador, calculados da lista de pedidos dele (sem ir ao banco). */
/**
 * A parte do criador já ganha num pedido pronto. Numa live, só a dos minutos
 * usados: o resto é pré-pago e pode voltar à loja se a live não acontecer.
 */
export function earnedShareCents(o: Pick<Order, "kind" | "creatorShareCents" | "billedMinutes" | "liveUsedSeconds">): number {
  if (o.kind !== "live") return o.creatorShareCents;
  const used = Math.min(1, o.liveUsedSeconds / Math.max(1, o.billedMinutes * 60));
  return Math.floor(o.creatorShareCents * used);
}

export function creatorStats(all: OrderView[]) {
  // Os vídeos que o criador pediu para si não são ganho nem pedido a aprovar.
  const list = all.filter((o) => !o.selfUse);
  const earned = list.filter((o) => o.status === "ready");
  const pending = list.filter((o) => o.status === "awaiting_creator" || o.status === "generating");
  const earnedCents = earned.reduce((s, o) => s + earnedShareCents(o), 0);
  // Lives liberadas: os minutos que ainda não foram ao ar seguem a receber.
  const unusedLiveCents = earned.reduce((s, o) => s + (o.creatorShareCents - earnedShareCents(o)), 0);
  return {
    earnedCents,
    earnedCount: earned.length,
    pendingCents: pending.reduce((s, o) => s + o.creatorShareCents, 0) + unusedLiveCents,
    pendingCount: pending.length,
    awaitingApproval: list.filter((o) => o.status === "awaiting_creator").length,
  };
}
