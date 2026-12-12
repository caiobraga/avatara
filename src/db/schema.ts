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
/**
 * Provedores do avatar (lib/providers.ts): "anam" (rosto e ombros, ao vivo e em
 * vídeo), "omnihuman" (corpo inteiro com o produto na mão, fal), "kling" (meio
 * corpo, mais barato, fal), "sync" (o vídeo gravado pelo próprio criador com a
 * fala nova na voz dele, Sync Labs na fal; só no uso próprio). Cada um tem o seu
 * minuto de plataforma.
 */
export const AVATAR_PROVIDERS = ["anam", "omnihuman", "kling", "sync"] as const;
export type AvatarProvider = (typeof AVATAR_PROVIDERS)[number];
/** Os provedores que uma loja pode pedir e o criador libera: o "sync" precisa do vídeo do próprio criador. */
export const SELLER_PROVIDERS = ["anam", "omnihuman", "kling"] as const satisfies readonly AvatarProvider[];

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
    /** Imagem de capa que o criador escolhe para a página pública (R2); null mostra o retrato ou o vídeo parado. */
    coverImageUrl: text("cover_image_url"),
    liveAvatar: text("live_avatar", { mode: "json" }).$type<LiveAvatarConfig>(),
    // Anam: o avatar realista do criador. Fala ao vivo na sala e grava os vídeos de produto.
    anamAvatarId: text("anam_avatar_id"),
    anamVoiceId: text("anam_voice_id"),
    /**
     * A conta (e-mail e senha, lib/auth.ts) dona do avatar. Com ela, só quem entra
     * nessa conta cuida do avatar; null é um avatar antigo, preso ao cookie do
     * navegador que o cadastrou, até a pessoa criar a conta ou entrar nela.
     */
    accountId: text("account_id"),
    /**
     * A voz do próprio criador (lib/voice.ts), clonada de uma amostra dele. A live
     * usa o clone na Anam (anamVoiceId passa a ser ele; anamStockVoiceId guarda a
     * voz padrão para voltar), e os vídeos usam o clone na MiniMax (falVoiceId).
     */
    anamStockVoiceId: text("anam_stock_voice_id"),
    falVoiceId: text("fal_voice_id"),
    voicePreviewUrl: text("voice_preview_url"),
    voiceClonedAt: text("voice_cloned_at"),
    /**
     * Foto do corpo (do quadril para cima), tirada no fim do vídeo de consentimento.
     * Chave no R2, sem URL pública: vai à fal como data URI (lib/full-body.ts).
     */
    bodyPhotoKey: text("body_photo_key"),
    /** "Foto para os vídeos": uma foto nítida do rosto (lib/video-photo.ts), que os modelos de vídeo usam no lugar do retrato da Anam. */
    videoPhotoKey: text("video_photo_key"),
    /**
     * Visual novo (lib/look.ts): o trabalho na fal que faz a foto com o fundo e a
     * roupa escolhidos, e a prévia pronta (URL no R2) esperando o criador aprovar.
     */
    lookJobId: text("look_job_id"),
    lookPreviewUrl: text("look_preview_url"),
    /** Legado: o preço por vídeo de antes da cobrança por minuto. Não é mais usado. */
    priceCents: integer("price_cents").notNull(),
    /** Licença de imagem por minuto de vídeo (gravado ou ao vivo), em centavos: o criador define. */
    licenseMinuteCents: integer("license_minute_cents").notNull().default(500),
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
    /**
     * Os provedores que o criador liberou para o avatar dele (a loja escolhe entre
     * eles no pedido). O primeiro é o padrão.
     */
    avatarProviders: text("avatar_providers", { mode: "json" })
      .$type<AvatarProvider[]>()
      .notNull()
      .default(sql`'["anam"]'`),
    /** Persona de demonstração: não pode ser editada pela demo pública. */
    demo: integer("demo", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("creators_handle_unique").on(t.handle), index("creators_account_idx").on(t.accountId)],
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
/**
 * Para que serve um link de consentimento: "license", o primeiro (licencia o
 * avatar); "new_face", um criador já licenciado grava de novo para refazer o rosto.
 */
export const CONSENT_PURPOSES = ["license", "new_face"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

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
    purpose: text("purpose", { enum: CONSENT_PURPOSES }).notNull().default("license"),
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
    /** Foto do produto no R2 (chave), só nos produtos de uma live. Sem ela, a tela mostra o emoji. */
    imageKey: text("image_key"),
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
  "cancelled", // a empresa cancelou antes de pagar
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** O roteiro gravado no pedido: o mesmo formato que o Claude devolve. */
export type { Script };

export const ORDER_KINDS = ["video", "live"] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
/**
 * O vídeo: "head" (rosto e ombros, Anam), "full_body" (corpo, mãos e o produto na
 * mão, OmniHuman) ou "own_video" (o vídeo que o criador gravou, com a boca
 * sincronizada à fala nova: lib/own-video.ts).
 */
/** live_record: minutos para gravar ao vivo, o avatar mexendo a boca com a voz do criador (lib/live.ts). */
export const VIDEO_FORMATS = ["head", "full_body", "own_video", "avatar_voice", "live_record"] as const;
export type VideoFormat = (typeof VIDEO_FORMATS)[number];

/**
 * Um pedido: alguém contrata minutos de um avatar. "video": um vídeo de produto
 * gravado. "live": um pacote de minutos ao vivo (no site ou levado pelo OBS a uma plataforma de live).
 */
export const orders = sqliteTable(
  "orders",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ORDER_KINDS }).notNull().default("video"),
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
    /** Minutos cobrados: a duração do vídeo arredondada para cima, ou o pacote da live. */
    billedMinutes: integer("billed_minutes").notNull().default(1),
    /** Dos minutos cobrados, quantos saíram dos grátis do mês do criador (uso próprio). */
    freeMinutes: integer("free_minutes").notNull().default(0),
    // Dinheiro em centavos. O criador recebe a licença menos o corte da plataforma.
    amountCents: integer("amount_cents").notNull(),
    platformFeeCents: integer("platform_fee_cents").notNull(),
    creatorShareCents: integer("creator_share_cents").notNull(),
    pixId: text("pix_id"),
    pixBrCode: text("pix_br_code"),
    pixQrImage: text("pix_qr_image"),
    pixExpiresAt: text("pix_expires_at"),
    pixAttempts: integer("pix_attempts").notNull().default(0),
    /** O checkout da AbacatePay (cartão e boleto), aberto quando o comprador escolhe pagar por ele. */
    checkoutId: text("checkout_id"),
    checkoutUrl: text("checkout_url"),
    /** O valor do pedido quando o checkout foi aberto: depois de uma edição de preço, o checkout antigo não vale. */
    checkoutAmountCents: integer("checkout_amount_cents"),
    devMode: integer("dev_mode", { mode: "boolean" }),
    /** O próprio criador pediu minutos do avatar dele: paga só o minuto de plataforma, sem licença e sem aprovação. */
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
    /**
     * Live: segundos já usados do pacote. Enquanto uma sessão está aberta, inclui
     * a reserva dela inteira; ao fechar, o servidor devolve o que a Anam não usou.
     */
    liveUsedSeconds: integer("live_used_seconds").notNull().default(0),
    /** Live: último sinal de vida da aba que está no ar; só para saber se outra aba está no ar. */
    liveTickAt: text("live_tick_at"),
    /** Live: rótulo da sessão aberta na Anam (clientLabel); null quando nenhuma sessão está aberta. */
    liveSessionLabel: text("live_session_label"),
    /** Live: quando a sessão aberta começou. */
    liveSessionStartedAt: text("live_session_started_at"),
    /** Live: segundos reservados para a sessão aberta (já somados em liveUsedSeconds). */
    liveSessionReservedSeconds: integer("live_session_reserved_seconds").notNull().default(0),
    /** Vídeo renderizado no servidor da Anam (POST /v1/avatar-videos); null quando o navegador grava. */
    format: text("format", { enum: VIDEO_FORMATS }).notNull().default("head"),
    /** O provedor que grava este pedido; define o minuto de plataforma (lib/providers.ts). */
    provider: text("provider", { enum: AVATAR_PROVIDERS }).notNull().default("anam"),
    /** A empresa (área da empresa, lib/company.ts) dona do pedido; null nos pedidos sem empresa. */
    companyId: text("company_id"),
    /** Corpo inteiro: a foto do produto que a loja mandou (chave no R2). */
    productImageKey: text("product_image_key"),
    /** Corpo inteiro: o trabalho na fal que monta a cena (o criador com o produto na mão). */
    sceneJobId: text("scene_job_id"),
    /** Corpo inteiro: a cena pronta, no R2; o criador aprova junto com o roteiro. */
    sceneImageUrl: text("scene_image_url"),
    renderJobId: text("render_job_id"),
    /** O MP4 da Anam no R2, sem o selo: a página do pedido põe o selo e manda o vídeo final. */
    renderSourceKey: text("render_source_key"),
    /**
     * "own_video": o vídeo que o criador mandou e um trecho do áudio dele (WAV,
     * para clonar a voz; null usa a voz padrão do avatar), no R2. Saem quando o
     * vídeo fica pronto.
     */
    sourceVideoKey: text("source_video_key"),
    sourceAudioKey: text("source_audio_key"),
    /** "Com o meu avatar": a gravação (lib/recordings.ts) de onde veio o áudio, e quantos segundos ele tem. */
    sourceRecordingId: text("source_recording_id"),
    sourceSeconds: integer("source_seconds"),
    videoUrl: text("video_url"),
    thumbnailUrl: text("thumbnail_url"),
    /** Última consulta à AbacatePay, para não martelar a API. */
    lastSyncedAt: text("last_synced_at"),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [
    index("orders_creator_idx").on(t.creatorId),
    index("orders_company_idx").on(t.companyId),
    uniqueIndex("orders_pix_unique").on(t.pixId),
    uniqueIndex("orders_checkout_unique").on(t.checkoutId),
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

/**
 * Uma loja do TikTok Shop autorizada para um pedido de live (OAuth do Partner
 * Center). Os tokens ficam cifrados (lib/tiktok-shop.ts); os produtos da loja
 * entram na vitrine daquela live.
 */
export const tiktokShopConnections = sqliteTable(
  "tiktok_shop_connections",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    openId: text("open_id").notNull(),
    sellerName: text("seller_name").notNull(),
    region: text("region"),
    shopName: text("shop_name"),
    shopCipher: text("shop_cipher"),
    /** Tokens cifrados com AES-GCM (chave derivada do segredo do servidor). */
    accessToken: text("access_token").notNull(),
    accessTokenExpiresAt: text("access_token_expires_at").notNull(),
    refreshToken: text("refresh_token").notNull(),
    refreshTokenExpiresAt: text("refresh_token_expires_at").notNull(),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("tiktok_shop_conn_order_unique").on(t.orderId)],
);

/**
 * Uma loja do Mercado Livre autorizada para um pedido de live (OAuth do
 * DevCenter). Os tokens ficam cifrados (lib/mercado-livre.ts); os anúncios
 * ativos da loja entram na vitrine daquela live.
 */
export const mercadoLivreConnections = sqliteTable(
  "mercado_livre_connections",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id),
    /** O id do vendedor no Mercado Livre. */
    userId: text("user_id").notNull(),
    nickname: text("nickname").notNull(),
    /** O site da conta (MLB no Brasil). */
    siteId: text("site_id"),
    /** Tokens cifrados com AES-GCM (chave derivada do segredo do servidor). */
    accessToken: text("access_token").notNull(),
    accessTokenExpiresAt: text("access_token_expires_at").notNull(),
    refreshToken: text("refresh_token").notNull(),
    refreshTokenExpiresAt: text("refresh_token_expires_at").notNull(),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("mercado_livre_conn_order_unique").on(t.orderId)],
);

/**
 * Empresa (loja) que contrata os avatares, sem login: o navegador guarda o id
 * assinado num cookie (lib/company.ts). Os pedidos e o catálogo ficam ligados a ela.
 */
export const companies = sqliteTable("companies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** CNPJ, só os dígitos (opcional). */
  document: text("document"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  defaultMarketplace: text("default_marketplace", { enum: MARKETPLACES }),
  /** Logo no R2 (URL pública). */
  logoUrl: text("logo_url"),
  /**
   * Versão do acesso: entra na assinatura do cookie e do link de acesso
   * (lib/company.ts). "Desconectar os outros navegadores" soma 1, e todo
   * cookie e link antigos deixam de valer.
   */
  accessVersion: integer("access_version").notNull().default(0),
  createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
});

/** Catálogo da empresa: produtos salvos para pedir vídeos de novo sem digitar tudo. */
export const companyProducts = sqliteTable(
  "company_products",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id),
    name: text("name").notNull(),
    details: text("details").notNull(),
    priceCents: integer("price_cents"),
    url: text("url"),
    marketplace: text("marketplace", { enum: MARKETPLACES }).notNull(),
    /** Foto do produto no R2 (chave), para o vídeo de corpo inteiro. */
    imageKey: text("image_key"),
    archived: integer("archived", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
    updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("company_products_company_idx").on(t.companyId)],
);

/** Contas de criador (lib/auth.ts): e-mail e senha. A senha só existe como hash PBKDF2. */
export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    /** Sempre em minúsculas e sem espaços. */
    email: text("email").notNull(),
    /** "pbkdf2-sha256$<iterações>$<sal base64url>$<hash base64url>". */
    passwordHash: text("password_hash").notNull(),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
    updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [uniqueIndex("accounts_email_unique").on(t.email)],
);

/** Sessões abertas: o cookie leva um token aleatório; aqui fica só o SHA-256 dele. "Sair" apaga a linha. */
export const accountSessions = sqliteTable(
  "account_sessions",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    expiresAt: text("expires_at").notNull(),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("account_sessions_account_idx").on(t.accountId)],
);

/**
 * Gravações do criador (lib/recordings.ts): vídeos que ele grava no site (câmera
 * ou tela com câmera) com a própria voz, sem IA e sem cobrança. Ficam no R2,
 * privadas: só o navegador do criador vê, pela rota /api/recordings/[id]/video.
 */
export type RecordingLayout =
  | { kind: "camera" }
  | { kind: "upload" }
  | { kind: "screen"; box: { x: number; y: number; w: number; h: number } };

export const recordings = sqliteTable(
  "recordings",
  {
    id: text("id").primaryKey(),
    creatorId: text("creator_id")
      .notNull()
      .references(() => creators.id),
    title: text("title").notNull(),
    /** O vídeo no R2 (chave). A versão editada no site troca o arquivo. */
    videoKey: text("video_key").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationSeconds: integer("duration_seconds"),
    /**
     * Como foi gravada: "camera", "screen" (a tela com a câmera num quadro; `box` é
     * esse quadro em frações do vídeo) ou "upload". O avatar entra no lugar do quadro.
     */
    layout: text("layout", { mode: "json" }).$type<RecordingLayout>(),
    /** Quantas vezes o criador salvou uma versão editada. */
    edits: integer("edits").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
    updatedAt: text("updated_at").notNull().default(sql`(CURRENT_TIMESTAMP)`),
  },
  (t) => [index("recordings_creator_idx").on(t.creatorId)],
);

/** Tetos diários (globais e por IP com hash) para a demo pública não virar custo sem fim. */
export const usage = sqliteTable("usage", {
  key: text("key").primaryKey(), // ex.: "chat:2026-11-28" ou "chat:ip:<hash>:2026-11-28"
  count: integer("count").notNull().default(0),
});

export type Creator = typeof creators.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Recording = typeof recordings.$inferSelect;
export type Account = typeof accounts.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type Company = typeof companies.$inferSelect;
export type CompanyProduct = typeof companyProducts.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type CreatorConsent = typeof creatorConsents.$inferSelect;
export type TikTokShopConnection = typeof tiktokShopConnections.$inferSelect;
export type MercadoLivreConnection = typeof mercadoLivreConnections.$inferSelect;
