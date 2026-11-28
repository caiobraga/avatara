import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Criador: a pessoa que licencia o próprio avatar (rosto + voz) para vídeos
 * de produto. O consentimento é explícito, registrado com data, e pode ser
 * revogado: sem licença ativa, o avatar some da vitrine.
 */
export const creators = sqliteTable("creators", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  handle: text("handle").notNull(),
  bio: text("bio").notNull(),
  niches: text("niches", { mode: "json" }).$type<string[]>().notNull(),
  /** Como o avatar fala: tom, gírias, jeito. Vai para o roteiro. */
  voiceStyle: text("voice_style").notNull(),
  imageUrl: text("image_url").notNull(),
  previewVideoUrl: text("preview_video_url"),
  // HeyGen: um avatar (look) pronto, ou só a foto (vídeo do tipo "image").
  heygenAvatarId: text("heygen_avatar_id"),
  heygenVoiceId: text("heygen_voice_id"),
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
  /** Avatar de demonstração (licenciado pela HeyGen), não uma pessoa real cadastrada. */
  demo: integer("demo", { mode: "boolean" }).notNull().default(false),
  createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
});

export const ORDER_STATUSES = [
  "blocked", // a IA barrou o produto (categoria proibida ou recusada pelo criador)
  "awaiting_payment",
  "awaiting_creator", // pago, esperando o criador aprovar o roteiro
  "generating",
  "ready",
  "rejected", // o criador recusou; o pagamento volta
  "failed", // a geração do vídeo falhou
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const MARKETPLACES = ["tiktok_shop", "shopee", "mercado_livre", "amazon", "outro"] as const;
export type Marketplace = (typeof MARKETPLACES)[number];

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
export const orders = sqliteTable("orders", {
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
  videoUrl: text("video_url"),
  thumbnailUrl: text("thumbnail_url"),
  createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
});

/** Teto diário de chamadas pagas (Claude e HeyGen) para a demo pública. */
export const usage = sqliteTable("usage", {
  key: text("key").primaryKey(), // ex.: "script:2026-11-28"
  count: integer("count").notNull().default(0),
});

export type Creator = typeof creators.$inferSelect;
export type Order = typeof orders.$inferSelect;
