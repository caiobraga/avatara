import crypto from "node:crypto";
import { and, eq, not, sql } from "drizzle-orm";
import { db } from "@/db";
import { products, tiktokShopConnections, type TikTokShopConnection } from "@/db/schema";
import { serverSecret } from "./guard";
import { newId } from "./ids";
import { ROOM_PRODUCTS_MAX } from "./market";

/**
 * TikTok Shop Open API (partner.tiktokshop.com), para a loja levar os produtos
 * dela para a live paga:
 * 1. a loja autoriza o app no Seller Center (OAuth, `service_id` do app);
 * 2. o código vira access_token e refresh_token (auth.tiktok-shops.com);
 * 3. com o token, lemos as lojas autorizadas (o `cipher` de cada uma) e os
 *    produtos ativos, que entram na vitrine da live (products.orderId).
 * Só leitura: nada é publicado nem alterado na loja. Precisa de um app no
 * TikTok Shop Partner Center (TIKTOK_SHOP_APP_KEY, _APP_SECRET, _SERVICE_ID),
 * com a URL de retorno `${APP_URL}/api/tiktok-shop/callback`. Só no servidor.
 */

const AUTH_HOST = "https://auth.tiktok-shops.com";
const API_HOST = "https://open-api.tiktokglobalshop.com";
/** Fora dos EUA (Brasil incluído); os EUA usam services.us.tiktokshop.com. */
const DEFAULT_AUTHORIZE_HOST = "https://services.tiktokshop.com";
/** Cookie do `state` do OAuth (contra CSRF), só nas rotas /api/tiktok-shop. */
export const TTS_STATE_COOKIE = "avatara_tiktok_state";
/** Produtos importados por live: a vitrine da sala mostra no máximo 12. */
export const TIKTOK_IMPORT_MAX = ROOM_PRODUCTS_MAX;
const TIMEOUT_MS = 15_000;

export class TikTokShopError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

interface Config {
  appKey: string;
  appSecret: string;
  serviceId: string;
  authorizeHost: string;
}

function config(): Config | null {
  const appKey = process.env.TIKTOK_SHOP_APP_KEY?.trim();
  const appSecret = process.env.TIKTOK_SHOP_APP_SECRET?.trim();
  const serviceId = process.env.TIKTOK_SHOP_SERVICE_ID?.trim();
  if (!appKey || !appSecret || !serviceId) return null;
  const authorizeHost = process.env.TIKTOK_SHOP_AUTHORIZE_HOST?.trim() || DEFAULT_AUTHORIZE_HOST;
  return { appKey, appSecret, serviceId, authorizeHost };
}

/** O app do Partner Center está configurado (as três variáveis)? */
export function tiktokShopConfigured(): boolean {
  return config() !== null;
}

function requireConfig(): Config {
  const c = config();
  if (!c) throw new TikTokShopError("A conexão com o TikTok Shop ainda não está configurada.");
  return c;
}

// ---------------------------------------------------------------- assinatura

/**
 * Assinatura de uma chamada da Open API (HMAC-SHA256, em hex):
 * as chaves da query, sem `sign` e `access_token`, em ordem alfabética, como
 * `{chave}{valor}`; antes delas o caminho, depois o corpo JSON (menos em
 * multipart/form-data); tudo entre dois app_secret, com o app_secret de chave.
 */
export function signRequest(input: {
  path: string;
  query: Record<string, string>;
  body?: string;
  secret: string;
  multipart?: boolean;
}): string {
  const params = Object.keys(input.query)
    .filter((k) => k !== "sign" && k !== "access_token")
    .sort()
    .map((k) => `${k}${input.query[k]}`)
    .join("");
  let text = `${input.path}${params}`;
  if (!input.multipart && input.body) text += input.body;
  text = `${input.secret}${text}${input.secret}`;
  return crypto.createHmac("sha256", input.secret).update(text).digest("hex");
}

// ---------------------------------------------------------------- OAuth

/** Link para a loja autorizar o app no TikTok Shop. `state` volta na URL de retorno. */
export function authorizeUrl(state: string): string {
  const c = requireConfig();
  const url = new URL("/open/authorize", c.authorizeHost);
  url.searchParams.set("service_id", c.serviceId);
  url.searchParams.set("state", state);
  return url.toString();
}

export interface TokenSet {
  accessToken: string;
  /** Unix, em segundos. */
  accessTokenExpireIn: number;
  refreshToken: string;
  refreshTokenExpireIn: number;
  openId: string;
  sellerName: string;
  sellerBaseRegion: string | null;
}

interface Envelope<T> {
  code?: number;
  message?: string;
  request_id?: string;
  data?: T;
}

async function getJson<T>(url: URL, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body || body.code !== 0 || !body.data) {
    // A mensagem do TikTok vai para o log, não para a tela (pode citar o app).
    console.error(
      JSON.stringify({
        event: "tiktok_shop.call_failed",
        path: url.pathname,
        status: res.status,
        code: body?.code,
        message: body?.message,
        requestId: body?.request_id,
      }),
    );
    throw new TikTokShopError("O TikTok Shop não respondeu como esperado. Tente de novo.", body?.code);
  }
  return body.data;
}

interface RawToken {
  access_token: string;
  access_token_expire_in: number;
  refresh_token: string;
  refresh_token_expire_in: number;
  open_id: string;
  seller_name: string;
  seller_base_region?: string;
}

function toTokenSet(d: RawToken): TokenSet {
  if (!d.access_token || !d.refresh_token) throw new TikTokShopError("O TikTok Shop não devolveu o acesso.");
  return {
    accessToken: d.access_token,
    accessTokenExpireIn: Number(d.access_token_expire_in),
    refreshToken: d.refresh_token,
    refreshTokenExpireIn: Number(d.refresh_token_expire_in),
    openId: d.open_id,
    sellerName: d.seller_name || "Loja do TikTok Shop",
    sellerBaseRegion: d.seller_base_region ?? null,
  };
}

/** O código da URL de retorno (vale 30 min, uma vez) vira os tokens da loja. */
export async function exchangeCode(authCode: string): Promise<TokenSet> {
  const c = requireConfig();
  const url = new URL("/api/v2/token/get", AUTH_HOST);
  url.searchParams.set("app_key", c.appKey);
  url.searchParams.set("app_secret", c.appSecret);
  url.searchParams.set("auth_code", authCode);
  // Sim, "authorized_code": é o valor que a API pede.
  url.searchParams.set("grant_type", "authorized_code");
  return toTokenSet(await getJson<RawToken>(url));
}

/** Um access_token novo (o de antes vale 7 dias). */
export async function refreshTokens(refreshToken: string): Promise<TokenSet> {
  const c = requireConfig();
  const url = new URL("/api/v2/token/refresh", AUTH_HOST);
  url.searchParams.set("app_key", c.appKey);
  url.searchParams.set("app_secret", c.appSecret);
  url.searchParams.set("refresh_token", refreshToken);
  url.searchParams.set("grant_type", "refresh_token");
  return toTokenSet(await getJson<RawToken>(url));
}

// ---------------------------------------------------------------- chamadas da loja

async function callApi<T>(input: {
  method: "GET" | "POST";
  path: string;
  accessToken: string;
  query?: Record<string, string>;
  body?: unknown;
}): Promise<T> {
  const c = requireConfig();
  const query: Record<string, string> = {
    ...input.query,
    app_key: c.appKey,
    timestamp: String(Math.floor(Date.now() / 1000)),
  };
  const body = input.body === undefined ? undefined : JSON.stringify(input.body);
  const sign = signRequest({ path: input.path, query, body, secret: c.appSecret });
  const url = new URL(input.path, API_HOST);
  for (const [k, v] of Object.entries({ ...query, sign })) url.searchParams.set(k, v);
  return getJson<T>(url, {
    method: input.method,
    headers: { "content-type": "application/json", "x-tts-access-token": input.accessToken },
    body,
  });
}

export interface AuthorizedShop {
  id: string;
  name: string;
  region: string | null;
  cipher: string;
}

/** As lojas que autorizaram o app (o `cipher` vai em cada chamada de produto). */
export async function getAuthorizedShops(accessToken: string): Promise<AuthorizedShop[]> {
  const data = await callApi<{ shops?: Array<Record<string, unknown>> }>({
    method: "GET",
    path: "/authorization/202309/shops",
    accessToken,
  });
  return (data.shops ?? []).flatMap((s) =>
    typeof s.cipher === "string" && s.cipher
      ? [
          {
            id: String(s.id ?? ""),
            name: typeof s.name === "string" ? s.name : "Loja",
            region: typeof s.region === "string" ? s.region : null,
            cipher: s.cipher,
          },
        ]
      : [],
  );
}

export interface ShopProduct {
  id: string;
  title: string;
  /** Centavos; null sem preço em reais. */
  priceCents: number | null;
}

/** Preço "29.90" em BRL vira 2990; outra moeda ou texto estranho, null. */
export function priceToCents(price: unknown, currency: unknown): number | null {
  if (currency !== "BRL") return null;
  const n = Number(price);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/** Os produtos ativos da loja, até `limit`. A resposta é lida com cuidado: só id, título e preço. */
export async function searchActiveProducts(accessToken: string, shopCipher: string, limit = TIKTOK_IMPORT_MAX) {
  const data = await callApi<{ products?: Array<Record<string, unknown>> }>({
    method: "POST",
    path: "/product/202502/products/search",
    accessToken,
    query: { page_size: String(Math.min(100, Math.max(1, limit))), shop_cipher: shopCipher },
    body: { status: "ACTIVATE" },
  });
  return (data.products ?? []).slice(0, limit).flatMap((p): ShopProduct[] => {
    const id = p.id == null ? "" : String(p.id);
    const title = typeof p.title === "string" ? p.title.trim() : "";
    if (!id || !title) return [];
    const skus = Array.isArray(p.skus) ? (p.skus as Array<Record<string, unknown>>) : [];
    const price = skus[0]?.price as Record<string, unknown> | undefined;
    return [{ id, title: title.slice(0, 120), priceCents: priceToCents(price?.sale_price, price?.currency) }];
  });
}

// ---------------------------------------------------------------- tokens guardados

/** Chave AES-256 dos tokens, derivada do segredo do servidor. */
function tokenKey(): Buffer {
  const secret = serverSecret();
  if (!secret) throw new TikTokShopError("O servidor está sem o segredo para guardar o acesso ao TikTok Shop.");
  return crypto.createHash("sha256").update(`tiktok-shop-token:${secret}`).digest();
}

/** Cifra um token da loja. `orderId` entra como dado autenticado: o token não serve em outra linha. */
export function sealToken(plain: string, orderId: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", tokenKey(), iv);
  cipher.setAAD(Buffer.from(orderId, "utf8"));
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

export function openToken(sealed: string, orderId: string): string {
  const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", tokenKey(), iv);
  decipher.setAAD(Buffer.from(orderId, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

const iso = (unix: number) => new Date(unix * 1000).toISOString();

/** Guarda (ou troca) a loja conectada de uma live. */
export async function saveConnection(orderId: string, tokens: TokenSet, shop: AuthorizedShop | null): Promise<void> {
  const values = {
    openId: tokens.openId,
    sellerName: tokens.sellerName.slice(0, 120),
    region: shop?.region ?? tokens.sellerBaseRegion,
    shopName: shop?.name.slice(0, 120) ?? null,
    shopCipher: shop?.cipher ?? null,
    accessToken: sealToken(tokens.accessToken, orderId),
    accessTokenExpiresAt: iso(tokens.accessTokenExpireIn),
    refreshToken: sealToken(tokens.refreshToken, orderId),
    refreshTokenExpiresAt: iso(tokens.refreshTokenExpireIn),
  };
  await db
    .insert(tiktokShopConnections)
    .values({ id: newId(), orderId, ...values })
    .onConflictDoUpdate({ target: tiktokShopConnections.orderId, set: values });
}

export async function getConnection(orderId: string): Promise<TikTokShopConnection | null> {
  const [c] = await db.select().from(tiktokShopConnections).where(eq(tiktokShopConnections.orderId, orderId));
  return c ?? null;
}

/** Desconecta: apaga os tokens. Os produtos saem com removeShopProducts. */
export async function deleteConnection(orderId: string): Promise<void> {
  await db.delete(tiktokShopConnections).where(eq(tiktokShopConnections.orderId, orderId));
}

/** O access_token da loja, renovado se vence em menos de 1 hora. */
async function freshAccessToken(conn: TikTokShopConnection): Promise<string> {
  if (new Date(conn.accessTokenExpiresAt).getTime() - Date.now() > 60 * 60_000) return openToken(conn.accessToken, conn.orderId);
  if (new Date(conn.refreshTokenExpiresAt).getTime() <= Date.now()) {
    throw new TikTokShopError("O acesso ao TikTok Shop venceu. Conecte a loja de novo.");
  }
  const tokens = await refreshTokens(openToken(conn.refreshToken, conn.orderId));
  await db
    .update(tiktokShopConnections)
    .set({
      accessToken: sealToken(tokens.accessToken, conn.orderId),
      accessTokenExpiresAt: iso(tokens.accessTokenExpireIn),
      refreshToken: sealToken(tokens.refreshToken, conn.orderId),
      refreshTokenExpiresAt: iso(tokens.refreshTokenExpireIn),
    })
    .where(eq(tiktokShopConnections.id, conn.id));
  return tokens.accessToken;
}

/** Prefixo do id dos produtos importados de uma live: separa-os dos digitados. */
function importPrefix(orderId: string): string {
  return `tts-${orderId}-`;
}

/** Os produtos importados desta live (os digitados ficam de fora). */
function importedOf(orderId: string) {
  const prefix = importPrefix(orderId);
  return and(eq(products.orderId, orderId), sql`substr(${products.id}, 1, ${prefix.length}) = ${prefix}`);
}

/**
 * Traz os produtos ativos da loja conectada para a vitrine da live, no lugar
 * dos importados antes. Os digitados ficam, e o total não passa de
 * ROOM_PRODUCTS_MAX. Ficam inativos na sala pública do criador: só a live
 * deste pedido os usa. Devolve quantos entraram.
 */
export async function importShopProducts(order: { id: string; creatorId: string }): Promise<number> {
  const conn = await getConnection(order.id);
  if (!conn) throw new TikTokShopError("Conecte a loja do TikTok Shop primeiro.");
  if (!conn.shopCipher) throw new TikTokShopError("A conta conectada não tem uma loja autorizada.");
  const token = await freshAccessToken(conn);
  const found = await searchActiveProducts(token, conn.shopCipher);
  const [typed] = await db
    .select({ n: sql<number>`count(*)` })
    .from(products)
    .where(and(eq(products.orderId, order.id), not(importedOf(order.id)!)));
  const room = Math.max(0, ROOM_PRODUCTS_MAX - Number(typed?.n ?? 0));
  const shop = conn.shopName ?? conn.sellerName;
  await removeShopProducts(order.id);
  const chosen = found.slice(0, room);
  for (const p of chosen) {
    await db.insert(products).values({
      id: `${importPrefix(order.id)}${p.id.replace(/[^\w-]/g, "")}`.slice(0, 120),
      creatorId: order.creatorId,
      name: p.title,
      priceCents: p.priceCents ?? 0,
      marketplace: "tiktok_shop",
      url: null,
      details: `${p.title}. Produto da loja ${shop} no TikTok Shop.`,
      emoji: "🛍️",
      sellerName: shop,
      orderId: order.id,
      active: false,
    });
  }
  return chosen.length;
}

/** Tira da live os produtos importados do TikTok Shop. Os digitados ficam. */
export async function removeShopProducts(orderId: string): Promise<void> {
  await db.delete(products).where(importedOf(orderId));
}
