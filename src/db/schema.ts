import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { LiveAvatarLook } from "@/lib/looks";

/** Como o avatar aparece na sala ao vivo. */
export interface LiveAvatarConfig {
  /** "3d": avatar 3D no navegador (grátis). "anam": vídeo em tempo real (pago). */
  kind: "3d" | "anam";
  /** Modelo .glb com visemas (para "3d"). */
  modelUrl?: string;
  body?: "F" | "M";
  /** Roupa, cabelo e fundo da sala. */
  look?: LiveAvatarLook;
  /** Tom e velocidade da voz do navegador. */
  pitch?: number;
  rate?: number;
}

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
    // HeyGen (vídeos sob demanda): um avatar (look) pronto, ou a foto.
    heygenAvatarId: text("heygen_avatar_id"),
    heygenVoiceId: text("heygen_voice_id"),
    // Anam (sala ao vivo premium): avatar criado a partir da foto do criador.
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
    consentAt: text("consent_at").notNull(),
    consentVersion: text("consent_version").notNull(),
    /** Persona de demonstração: não pode ser editada pela demo pública. */
    demo: integer("demo", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("creators_handle_unique").on(t.handle)],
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
  "generating",
  "ready",
  "rejected", // o criador recusou; o pagamento volta (simulado no Modo Teste)
  "failed", // a geração do vídeo falhou
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface Script {
  categoria: string;
  bloqueado: boolean;
  motivo_bloqueio: string | null;
  gancho: string;
  fala: string;
  legenda: string;
  hashtags: string[];
  alertas: string[];
}

/** Um pedido: um vendedor contrata um vídeo de um avatar para um produto. */
export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    sellerName: text("seller_name").notNull(),
    sellerEmail: text("seller_email").notNull(),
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
    paidAt: text("paid_at"),
    approvedAt: text("approved_at"),
    heygenVideoId: text("heygen_video_id"),
    videoAttempts: integer("video_attempts").notNull().default(0),
    videoUrl: text("video_url"),
    thumbnailUrl: text("thumbnail_url"),
    /** Última consulta à AbacatePay/HeyGen, para não martelar as APIs. */
    lastSyncedAt: text("last_synced_at"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [
    index("orders_creator_idx").on(t.creatorId),
    uniqueIndex("orders_pix_unique").on(t.pixId),
    index("orders_video_idx").on(t.heygenVideoId),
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
export type Product = typeof products.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
