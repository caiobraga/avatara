import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { LiveAvatarLook } from "@/lib/looks";
import type { Script } from "@/lib/script-schema";

/** Como o avatar aparece na sala ao vivo. */
export interface LiveAvatarConfig {
  gender: "F" | "M";
  look?: LiveAvatarLook;
  /** Tom e velocidade da voz do aparelho (modo "voice"). */
  pitch?: number;
  rate?: number;
}

export const CONSENT_STATUSES = ["pending", "accepted", "revoked"] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

/**
 * Criador: a pessoa que licencia o próprio avatar (rosto + voz). O consentimento
 * é explícito, registrado com data e versão dos termos, e pode ser revogado:
 * sem licença ativa, o avatar some da vitrine e da sala ao vivo.
 */
export const creators = sqliteTable(
  "creators",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    handle: text("handle").notNull(),
    bio: text("bio").notNull(),
    niches: text("niches", { mode: "json" }).$type<string[]>().notNull(),
    /** Como o avatar fala: tom, gírias, jeito. Vai para o roteiro e para a conversa. */
    voiceStyle: text("voice_style").notNull(),
    /** Primeira fala na sala ao vivo. */
    greeting: text("greeting"),
    imageUrl: text("image_url").notNull(),
    previewVideoUrl: text("preview_video_url"),
    liveAvatar: text("live_avatar", { mode: "json" }).$type<LiveAvatarConfig>(),
    // Anam: o avatar realista do criador. Fala ao vivo na sala e grava os vídeos de produto.
    anamAvatarId: text("anam_avatar_id"),
    anamVoiceId: text("anam_voice_id"),
    priceCents: integer("price_cents").notNull(),
    /** Categorias que o criador não aceita divulgar, além das proibidas para todos. */
    blockedCategories: text("blocked_categories", { mode: "json" })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    autoApprove: integer("auto_approve", { mode: "boolean" }).notNull().default(false),
    licenseActive: integer("license_active", { mode: "boolean" }).notNull().default(true),
    /**
     * "pending": cadastrado, esperando o vídeo de consentimento (fora da vitrine).
     * "accepted": o vídeo passou; só então o avatar existe e a licença pode ficar ativa.
     * "revoked": o criador revogou; o rosto foi apagado e a licença não volta.
     */
    consentStatus: text("consent_status", { enum: CONSENT_STATUSES }).notNull().default("accepted"),
    consentAt: text("consent_at").notNull(),
    consentVersion: text("consent_version").notNull(),
    /** Persona de demonstração: não pode ser editada pela demo pública. */
    demo: integer("demo", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("creators_handle_unique").on(t.handle)],
);

export const CONSENT_ATTEMPT_STATUSES = [
  "waiting", // link aberto, esperando o vídeo
  "checking", // vídeo recebido, conferindo a fala
  "accepted",
  "rejected", // a fala não bateu (nome, código ou autorização)
  "review", // sem transcrição automática: fica para conferir à mão
] as const;
export type ConsentAttemptStatus = (typeof CONSENT_ATTEMPT_STATUSES)[number];

/**
 * Uma tentativa de consentimento em vídeo: um
 * link de uso único que vale 24 h, um código aleatório lido em voz alta e o
 * vídeo gravado pela própria pessoa. O registro fica mesmo depois de revogado,
 * mas o vídeo e a foto são apagados.
 */
export const creatorConsents = sqliteTable(
  "creator_consents",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    /** SHA-256 do token do link. O token em si nunca é gravado. */
    tokenHash: text("token_hash").notNull(),
    /** Código de 6 dígitos que a pessoa lê no vídeo: impede reaproveitar um vídeo antigo. */
    code: text("code").notNull(),
    /** Nome completo, como a pessoa o diz no vídeo. */
    fullName: text("full_name").notNull(),
    termsVersion: text("terms_version").notNull(),
    status: text("status", { enum: CONSENT_ATTEMPT_STATUSES }).notNull().default("waiting"),
    statusReason: text("status_reason"),
    expiresAt: text("expires_at").notNull(),
    /** Chaves no R2 (não são URLs públicas). Ficam nulas depois da revogação. */
    videoKey: text("video_key"),
    frameKey: text("frame_key"),
    transcript: text("transcript"),
    ipHash: text("ip_hash"),
    userAgent: text("user_agent"),
    submittedAt: text("submitted_at"),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("creator_consents_token_unique").on(t.tokenHash), index("creator_consents_creator_idx").on(t.creatorId)],
);

/**
 * Visual (roupa) extra do avatar: a pessoa grava alguns segundos de frente, já
 * com a roupa, e o quadro vira outro avatar realista da Anam com o mesmo rosto.
 * Apagado junto com a licença.
 */
export const creatorOutfits = sqliteTable(
  "creator_outfits",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    name: text("name").notNull(),
    anamAvatarId: text("anam_avatar_id").notNull(),
    imageUrl: text("image_url").notNull(),
    previewVideoUrl: text("preview_video_url"),
    /** Chave no R2 do quadro gravado (a foto de origem). */
    frameKey: text("frame_key"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("creator_outfits_creator_idx").on(t.creatorId)],
);

export const STUDIO_VIDEO_STATUSES = ["uploading", "ready"] as const;

/**
 * Vídeo exportado no estúdio e guardado na "Minha área". O arquivo fica no R2
 * (chave privada, servido só pela rota com o cookie de quem gravou). Apagado
 * junto com a licença.
 */
export const studioVideos = sqliteTable(
  "studio_videos",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    title: text("title").notNull(),
    videoKey: text("video_key").notNull(),
    thumbKey: text("thumb_key"),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationMs: integer("duration_ms").notNull(),
    status: text("status", { enum: STUDIO_VIDEO_STATUSES }).notNull().default("uploading"),
    /** Upload em partes do R2, enquanto status = "uploading". */
    uploadId: text("upload_id"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("studio_videos_creator_idx").on(t.creatorId)],
);

export const MARKETPLACES = ["tiktok_shop", "shopee", "mercado_livre", "amazon", "outro"] as const;
export type Marketplace = (typeof MARKETPLACES)[number];

/** Produto que o avatar apresenta na sala ao vivo (vitrine do criador ou de um pedido). */
export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    name: text("name").notNull(),
    priceCents: integer("price_cents").notNull(),
    marketplace: text("marketplace", { enum: MARKETPLACES }).notNull(),
    url: text("url"),
    /** Fatos do vendedor. O avatar só pode falar o que está aqui. */
    details: text("details").notNull(),
    emoji: text("emoji").notNull().default("🛍️"),
    sellerName: text("seller_name").notNull(),
    orderId: text("order_id"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("products_creator_idx").on(t.creatorId)],
);

export const ORDER_STATUSES = [
  "blocked", // a revisão barrou o produto
  "awaiting_payment",
  "awaiting_creator", // pago, esperando o criador aprovar o roteiro
  "generating", // aprovado: o avatar grava o vídeo na página do pedido
  "ready",
  "rejected", // o criador recusou; a devolução ainda não é automática
  "failed", // a gravação do vídeo não terminou
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** O roteiro gravado no pedido: o mesmo formato que o Claude devolve. */
export type { Script };

/** Um pedido: um vendedor contrata um vídeo de um avatar para um produto. */
export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    sellerName: text("seller_name").notNull(),
    marketplace: text("marketplace", { enum: MARKETPLACES }).notNull(),
    productName: text("product_name").notNull(),
    productUrl: text("product_url"),
    productPriceCents: integer("product_price_cents"),
    productDetails: text("product_details").notNull(),
    script: text("script", { mode: "json" }).$type<Script>(),
    status: text("status", { enum: ORDER_STATUSES }).notNull(),
    statusReason: text("status_reason"),
    // Dinheiro em centavos. O criador recebe o preço menos a taxa da plataforma.
    amountCents: integer("amount_cents").notNull(),
    platformFeeCents: integer("platform_fee_cents").notNull(),
    creatorShareCents: integer("creator_share_cents").notNull(),
    pixId: text("pix_id"),
    pixBrCode: text("pix_br_code"),
    pixQrImage: text("pix_qr_image"),
    pixExpiresAt: text("pix_expires_at"),
    pixAttempts: integer("pix_attempts").notNull().default(0),
    devMode: integer("dev_mode", { mode: "boolean" }),
    /** O próprio criador pediu um vídeo do avatar dele, no preço reduzido: sem repasse e sem aprovação. */
    selfUse: integer("self_use", { mode: "boolean" }).notNull().default(false),
    paidAt: text("paid_at"),
    approvedAt: text("approved_at"),
    /** Aprovações do vídeo (a primeira e cada "Tentar de novo"): entra no nome do arquivo no R2. */
    videoAttempts: integer("video_attempts").notNull().default(0),
    /** Quando uma aba começou a gravar (lib/recording.ts). Só uma aba grava por vez. */
    recordingStartedAt: text("recording_started_at"),
    /** SHA-256 do token que autoriza o envio do vídeo. O token em si nunca é gravado. */
    recordingTokenHash: text("recording_token_hash"),
    /** Gravações começadas nesta aprovação: cada uma abre uma sessão paga da Anam. */
    recordingClaims: integer("recording_claims").notNull().default(0),
    videoUrl: text("video_url"),
    thumbnailUrl: text("thumbnail_url"),
    /** Última consulta à AbacatePay, para não martelar a API. */
    lastSyncedAt: text("last_synced_at"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [
    index("orders_creator_idx").on(t.creatorId),
    uniqueIndex("orders_pix_unique").on(t.pixId),
  ],
);

/** Uma conversa de um visitante com um avatar na sala ao vivo. */
export const chatConversations = sqliteTable(
  "chat_conversations",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    visitorId: text("visitor_id").notNull(),
    messageCount: integer("message_count").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("chat_conv_creator_idx").on(t.creatorId)],
);

/**
 * Tudo o que o avatar disse fica registrado: o criador pode auditar cada fala.
 * Também guarda o uso de tokens para conferir custo.
 */
export const chatMessages = sqliteTable(
  "chat_messages",
  {
    id: text("id").primaryKey(),
    conversationId: text("conversation_id")
      .notNull()
      .references(() => chatConversations.id),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    productId: text("product_id"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("chat_msg_conv_idx").on(t.conversationId, t.createdAt)],
);

/** Tetos diários (globais e por IP com hash) para a demo pública não virar custo sem fim. */
export const usage = sqliteTable("usage", {
  key: text("key").primaryKey(), // ex.: "chat:2026-11-28" ou "chat:ip:<hash>:2026-11-28"
  count: integer("count").notNull().default(0),
});

export type Creator = typeof creators.$inferSelect;
export type CreatorOutfit = typeof creatorOutfits.$inferSelect;
export type StudioVideo = typeof studioVideos.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type CreatorConsent = typeof creatorConsents.$inferSelect;
