import crypto from "node:crypto";
import { and, eq, not, sql } from "drizzle-orm";
import { db } from "@/db";
import { mercadoLivreConnections, products, type MercadoLivreConnection } from "@/db/schema";
import { serverSecret } from "./guard";
import { newId } from "./ids";
import { appUrl, ROOM_PRODUCTS_MAX } from "./market";

/**
 * API do Mercado Livre (developers.mercadolivre.com.br), para a loja levar os
 * anúncios ativos dela para a live paga, como o TikTok Shop (lib/tiktok-shop.ts):
 * 1. a loja autoriza o app em auth.mercadolivre.com.br (OAuth, `client_id`);
 * 2. o código vira access_token (6 h) e refresh_token (6 meses, uso único);
 * 3. com o token, lemos o vendedor (`/users/me`) e os anúncios ativos, que
 *    entram na vitrine da live (products.orderId).
 * Só leitura: nada é publicado nem alterado na loja. O app do DevCenter passa
 * por análise do Mercado Livre (ML_CLIENT_ID, ML_CLIENT_SECRET), com a URL de retorno
 * `${APP_URL}/api/mercado-livre/callback`, fixa: o Mercado Livre não aceita
 * parte variável nela, por isso o pedido vai no `state`. Só no servidor.
 */

const API_HOST = "https://api.mercadolibre.com";
/** Lojas do Brasil (MLB). Outro país: ML_AUTH_HOST (ex.: https://auth.mercadolibre.com.ar). */
const DEFAULT_AUTH_HOST = "https://auth.mercadolivre.com.br";
/** Cookie do `state` do OAuth (contra CSRF), só nas rotas /api/mercado-livre. */
export const ML_STATE_COOKIE = "avatara_ml_state";
export const ML_CALLBACK_PATH = "/api/mercado-livre/callback";
/** O refresh_token vale 6 meses; a API não diz quando ele vence. */
const REFRESH_TOKEN_DAYS = 180;
/** O /items aceita até 20 ids por chamada. */
const MULTIGET_MAX = 20;
const TIMEOUT_MS = 15_000;

export class MercadoLivreError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

interface Config {
  clientId: string;
  clientSecret: string;
  authHost: string;
}

function config(): Config | null {
  const clientId = process.env.ML_CLIENT_ID?.trim();
  const clientSecret = process.env.ML_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const authHost = process.env.ML_AUTH_HOST?.trim() || DEFAULT_AUTH_HOST;
  return { clientId, clientSecret, authHost };
}

/** O app do DevCenter está configurado (as duas variáveis)? */
export function mercadoLivreConfigured(): boolean {
  return config() !== null;
}

function requireConfig(): Config {
  const c = config();
  if (!c) throw new MercadoLivreError("A conexão com o Mercado Livre ainda não está configurada.");
  return c;
}

/** A URL de retorno, igual à cadastrada no app (o Mercado Livre compara letra a letra). */
export function redirectUri(): string {
  return `${appUrl()}${ML_CALLBACK_PATH}`;
}

// ---------------------------------------------------------------- OAuth

/** Link para a loja autorizar o app no Mercado Livre. `state` volta na URL de retorno. */
export function authorizeUrl(state: string): string {
  const c = requireConfig();
  const url = new URL("/authorization", c.authHost);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", c.clientId);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  return url.toString();
}

export interface TokenSet {
  accessToken: string;
  /** Unix, em segundos. */
  accessTokenExpiresAt: number;
  refreshToken: string;
  refreshTokenExpiresAt: number;
  userId: string;
}

/** Erro do Mercado Livre: a mensagem vai para o log, não para a tela. */
function fail(path: string, status: number, body: Record<string, unknown> | null): never {
  console.error(
    JSON.stringify({
      event: "mercado_livre.call_failed",
      path,
      status,
      error: body?.error,
      message: body?.message,
    }),
  );
  if (status === 401 || body?.error === "invalid_grant") {
    throw new MercadoLivreError("O acesso ao Mercado Livre venceu ou foi revogado. Conecte a loja de novo.", status);
  }
  throw new MercadoLivreError("O Mercado Livre não respondeu como esperado. Tente de novo.", status);
}

async function fetchJson<T>(url: URL, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || body == null) fail(url.pathname, res.status, body as Record<string, unknown> | null);
  return body;
}

/** A resposta do /oauth/token, lida com cuidado. `now` em segundos. */
export function toTokenSet(d: Record<string, unknown>, now = Math.floor(Date.now() / 1000)): TokenSet {
  const accessToken = typeof d.access_token === "string" ? d.access_token : "";
  const refreshToken = typeof d.refresh_token === "string" ? d.refresh_token : "";
  if (!accessToken || !refreshToken || d.user_id == null) {
    throw new MercadoLivreError("O Mercado Livre não devolveu o acesso.");
  }
  const expiresIn = Number(d.expires_in);
  return {
    accessToken,
    accessTokenExpiresAt: now + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 6 * 3600),
    refreshToken,
    refreshTokenExpiresAt: now + REFRESH_TOKEN_DAYS * 86_400,
    userId: String(d.user_id),
  };
}

async function postToken(params: Record<string, string>): Promise<TokenSet> {
  const c = requireConfig();
  const body = new URLSearchParams({ ...params, client_id: c.clientId, client_secret: c.clientSecret });
  const data = await fetchJson<Record<string, unknown>>(new URL("/oauth/token", API_HOST), {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  return toTokenSet(data);
}

/** O código da URL de retorno (vale uma vez) vira os tokens da loja. */
export async function exchangeCode(code: string): Promise<TokenSet> {
  return postToken({ grant_type: "authorization_code", code, redirect_uri: redirectUri() });
}

/** Um access_token novo. O refresh_token também muda: o de antes não vale mais. */
export async function refreshTokens(refreshToken: string): Promise<TokenSet> {
  return postToken({ grant_type: "refresh_token", refresh_token: refreshToken });
}

// ---------------------------------------------------------------- chamadas da loja

async function callApi<T>(path: string, accessToken: string, query?: Record<string, string>): Promise<T> {
  const url = new URL(path, API_HOST);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  return fetchJson<T>(url, { headers: { accept: "application/json", authorization: `Bearer ${accessToken}` } });
}

export interface Seller {
  id: string;
  nickname: string;
  siteId: string | null;
}

/** O vendedor dono do token. */
export async function getSeller(accessToken: string): Promise<Seller> {
  const d = await callApi<Record<string, unknown>>("/users/me", accessToken);
  if (d.id == null) throw new MercadoLivreError("O Mercado Livre não devolveu o vendedor.");
  return {
    id: String(d.id),
    nickname: typeof d.nickname === "string" && d.nickname ? d.nickname : "Loja do Mercado Livre",
    siteId: typeof d.site_id === "string" ? d.site_id : null,
  };
}

export interface ShopProduct {
  id: string;
  title: string;
  /** Centavos; null sem preço em reais. */
  priceCents: number | null;
  url: string | null;
}

/** Preço 29.9 em BRL vira 2990; outra moeda ou texto estranho, null. */
export function priceToCents(price: unknown, currency: unknown): number | null {
  if (currency !== "BRL") return null;
  const n = Number(price);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

/** Só links do próprio Mercado Livre vão para a vitrine. */
function safePermalink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const u = new URL(value);
    const ok = u.protocol === "https:" && /(^|\.)mercadoli(vre|bre)\.com(\.[a-z]{2})?$/.test(u.hostname);
    return ok ? u.toString().slice(0, 500) : null;
  } catch {
    return null;
  }
}

/** Um item do multiget (`[{ code, body }]`) vira um produto, ou nada. */
export function toShopProduct(entry: unknown): ShopProduct | null {
  const e = entry as { code?: unknown; body?: Record<string, unknown> } | null;
  if (!e || e.code !== 200 || !e.body) return null;
  const b = e.body;
  const id = typeof b.id === "string" ? b.id : "";
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (!id || !title || (b.status != null && b.status !== "active")) return null;
  return {
    id,
    title: title.slice(0, 120),
    priceCents: priceToCents(b.price, b.currency_id),
    url: safePermalink(b.permalink),
  };
}

/** Os anúncios ativos do vendedor, até `limit`. Só id, título, preço e link. */
export async function searchActiveProducts(accessToken: string, userId: string, limit = ROOM_PRODUCTS_MAX) {
  const take = Math.min(MULTIGET_MAX, Math.max(1, limit));
  const search = await callApi<{ results?: unknown[] }>(`/users/${encodeURIComponent(userId)}/items/search`, accessToken, {
    status: "active",
    limit: String(take),
  });
  const ids = (search.results ?? []).filter((x): x is string => typeof x === "string" && /^[A-Z]{3}\d+$/.test(x)).slice(0, take);
  if (ids.length === 0) return [];
  const items = await callApi<unknown[]>("/items", accessToken, {
    ids: ids.join(","),
    attributes: "id,title,price,currency_id,permalink,status",
  });
  return (Array.isArray(items) ? items : []).flatMap((x) => {
    const p = toShopProduct(x);
    return p ? [p] : [];
  });
}

// ---------------------------------------------------------------- tokens guardados

/** Chave AES-256 dos tokens, derivada do segredo do servidor (outra que a do TikTok Shop). */
function tokenKey(): Buffer {
  const secret = serverSecret();
  if (!secret) throw new MercadoLivreError("O servidor está sem o segredo para guardar o acesso ao Mercado Livre.");
  return crypto.createHash("sha256").update(`mercado-livre-token:${secret}`).digest();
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

function sealedTokens(tokens: TokenSet, orderId: string) {
  return {
    accessToken: sealToken(tokens.accessToken, orderId),
    accessTokenExpiresAt: iso(tokens.accessTokenExpiresAt),
    refreshToken: sealToken(tokens.refreshToken, orderId),
    refreshTokenExpiresAt: iso(tokens.refreshTokenExpiresAt),
  };
}

/** Guarda (ou troca) a loja conectada de uma live. */
export async function saveConnection(orderId: string, tokens: TokenSet, seller: Seller): Promise<void> {
  const values = {
    userId: tokens.userId,
    nickname: seller.nickname.slice(0, 120),
    siteId: seller.siteId,
    ...sealedTokens(tokens, orderId),
  };
  await db
    .insert(mercadoLivreConnections)
    .values({ id: newId(), orderId, ...values })
    .onConflictDoUpdate({ target: mercadoLivreConnections.orderId, set: values });
}

export async function getConnection(orderId: string): Promise<MercadoLivreConnection | null> {
  const [c] = await db.select().from(mercadoLivreConnections).where(eq(mercadoLivreConnections.orderId, orderId));
  return c ?? null;
}

/** Desconecta: apaga os tokens. Os produtos saem com removeShopProducts. */
export async function deleteConnection(orderId: string): Promise<void> {
  await db.delete(mercadoLivreConnections).where(eq(mercadoLivreConnections.orderId, orderId));
}

/** O access_token da loja, renovado se vence em menos de 30 min (ele dura 6 h). */
async function freshAccessToken(conn: MercadoLivreConnection): Promise<string> {
  if (new Date(conn.accessTokenExpiresAt).getTime() - Date.now() > 30 * 60_000) return openToken(conn.accessToken, conn.orderId);
  if (new Date(conn.refreshTokenExpiresAt).getTime() <= Date.now()) {
    throw new MercadoLivreError("O acesso ao Mercado Livre venceu. Conecte a loja de novo.");
  }
  const tokens = await refreshTokens(openToken(conn.refreshToken, conn.orderId));
  // O refresh_token é de uso único: o novo vai para o banco na mesma hora.
  await db.update(mercadoLivreConnections).set(sealedTokens(tokens, conn.orderId)).where(eq(mercadoLivreConnections.id, conn.id));
  return tokens.accessToken;
}

/** Prefixo do id dos produtos importados de uma live: separa-os dos digitados e dos do TikTok Shop. */
function importPrefix(orderId: string): string {
  return `ml-${orderId}-`;
}

/** Os produtos importados do Mercado Livre nesta live. */
function importedOf(orderId: string) {
  const prefix = importPrefix(orderId);
  return and(eq(products.orderId, orderId), sql`substr(${products.id}, 1, ${prefix.length}) = ${prefix}`);
}

/**
 * Traz os anúncios ativos da loja conectada para a vitrine da live, no lugar
 * dos importados antes do Mercado Livre. Os outros produtos da live ficam, e o
 * total não passa de ROOM_PRODUCTS_MAX. Ficam inativos na sala pública do
 * criador: só a live deste pedido os usa. Devolve quantos entraram.
 */
export async function importShopProducts(order: { id: string; creatorId: string }): Promise<number> {
  const conn = await getConnection(order.id);
  if (!conn) throw new MercadoLivreError("Conecte a loja do Mercado Livre primeiro.");
  const token = await freshAccessToken(conn);
  const found = await searchActiveProducts(token, conn.userId);
  const [others] = await db
    .select({ n: sql<number>`count(*)` })
    .from(products)
    .where(and(eq(products.orderId, order.id), not(importedOf(order.id)!)));
  const room = Math.max(0, ROOM_PRODUCTS_MAX - Number(others?.n ?? 0));
  await removeShopProducts(order.id);
  const chosen = found.slice(0, room);
  for (const p of chosen) {
    await db.insert(products).values({
      id: `${importPrefix(order.id)}${p.id.replace(/[^\w-]/g, "")}`.slice(0, 120),
      creatorId: order.creatorId,
      name: p.title,
      priceCents: p.priceCents ?? 0,
      marketplace: "mercado_livre",
      url: p.url,
      details: `${p.title}. Produto da loja ${conn.nickname} no Mercado Livre.`,
      emoji: "🛍️",
      sellerName: conn.nickname,
      orderId: order.id,
      active: false,
    });
  }
  return chosen.length;
}

/** Tira da live os produtos importados do Mercado Livre. Os outros ficam. */
export async function removeShopProducts(orderId: string): Promise<void> {
  await db.delete(products).where(importedOf(orderId));
}
