import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";
import { db } from "@/db";
import { accounts, accountSessions, creators } from "@/db/schema";
import { safeEqual } from "./crypto";
import { newId } from "./ids";

/**
 * Contas de criador: e-mail e senha. A senha vira hash PBKDF2-SHA256 com sal
 * aleatório (100.000 rodadas, o máximo que o Workers aceita); o texto da senha
 * nunca é gravado nem vai para o log. Entrar abre uma sessão: o cookie
 * httpOnly leva um token aleatório, e o banco guarda só o SHA-256 dele, então
 * "Sair" (apagar a linha) vale na hora, e um vazamento do banco não abre sessão.
 * Um avatar com conta (creators.accountId) só é cuidado por quem entra nela
 * (app/criador/access.ts). Só no servidor.
 */

export const SESSION_COOKIE = "avatara_sessao";
const SESSION_DAYS = 30;
export const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;
const PBKDF2_ITERATIONS = 100_000;

export class AuthError extends Error {}

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");

/** O e-mail como é gravado: sem espaços, em minúsculas. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validEmail(email: string): boolean {
  return email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** O problema da senha nova, ou null. */
export function passwordProblem(password: string, email?: string): string | null {
  if (password.length < PASSWORD_MIN) return `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return "A senha é longa demais.";
  if (email && password.toLowerCase() === email) return "A senha não pode ser o seu e-mail.";
  if (/^(.)\1+$/.test(password) || ["12345678", "123456789", "password", "senha123", "qwertyui"].includes(password.toLowerCase())) {
    return "Essa senha é fácil de adivinhar. Escolha outra.";
  }
  return null;
}

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${iterations}$${b64url(salt)}$${b64url(await pbkdf2(password, salt, iterations))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split("$");
  const iterations = Number(iter);
  if (scheme !== "pbkdf2-sha256" || !salt || !hash || !(iterations > 0 && iterations <= PBKDF2_ITERATIONS)) return false;
  const derived = await pbkdf2(password, Uint8Array.from(Buffer.from(salt, "base64url")), iterations);
  return safeEqual(b64url(derived), hash);
}

/** Um hash de mentira, para "e-mail não existe" levar o mesmo tempo que "senha errada". */
let decoyHash: Promise<string> | null = null;

async function sha256(text: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Abre uma sessão e grava o cookie. Só numa Server Action ou num Route Handler. */
async function openSession(accountId: string): Promise<void> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await db.insert(accountSessions).values({ id: await sha256(token), accountId, expiresAt: expires.toISOString() });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    expires,
    path: "/",
  });
}

/** A conta da sessão deste navegador, ou null. Uma leitura por requisição. */
export const currentAccountId = cache(async (): Promise<string | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const [row] = await db
    .select({ accountId: accountSessions.accountId })
    .from(accountSessions)
    .where(and(eq(accountSessions.id, await sha256(token)), gt(accountSessions.expiresAt, new Date().toISOString())));
  return row?.accountId ?? null;
});

export async function currentAccountEmail(): Promise<string | null> {
  const id = await currentAccountId();
  if (!id) return null;
  const [row] = await db.select({ email: accounts.email }).from(accounts).where(eq(accounts.id, id));
  return row?.email ?? null;
}

/** Os avatares da conta. */
export async function accountCreatorIds(accountId: string): Promise<string[]> {
  return (await db.select({ id: creators.id }).from(creators).where(eq(creators.accountId, accountId))).map((r) => r.id);
}

/**
 * Passa para a conta os avatares que este navegador cadastrou antes de ter
 * conta (os do cookie antigo, só os ainda sem conta). Devolve quantos passou.
 */
async function claimCreators(accountId: string, browserCreatorIds: string[]): Promise<number> {
  if (!browserCreatorIds.length) return 0;
  const free = await db
    .select({ id: creators.id })
    .from(creators)
    .where(and(inArray(creators.id, browserCreatorIds), isNull(creators.accountId), eq(creators.demo, false)));
  if (!free.length) return 0;
  await db
    .update(creators)
    .set({ accountId })
    .where(and(inArray(creators.id, free.map((f) => f.id)), isNull(creators.accountId)));
  return free.length;
}

/** A conta em que a pessoa entrou, e quantos avatares deste navegador passaram para ela. */
export interface Entered {
  accountId: string;
  claimed: number;
}

export async function signUp(rawEmail: string, password: string, browserCreatorIds: string[]): Promise<Entered> {
  const email = normalizeEmail(rawEmail);
  if (!validEmail(email)) throw new AuthError("Confira o e-mail.");
  const problem = passwordProblem(password, email);
  if (problem) throw new AuthError(problem);
  const [taken] = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.email, email));
  if (taken) throw new AuthError("Já existe uma conta com esse e-mail. Entre com a sua senha.");
  const id = newId();
  try {
    await db.insert(accounts).values({ id, email, passwordHash: await hashPassword(password) });
  } catch (err) {
    // Dois envios ao mesmo tempo: o índice único segura o segundo.
    if (String(err instanceof Error && err.cause ? err.cause : err).includes("UNIQUE")) {
      throw new AuthError("Já existe uma conta com esse e-mail. Entre com a sua senha.");
    }
    throw err;
  }
  await openSession(id);
  return { accountId: id, claimed: await claimCreators(id, browserCreatorIds) };
}

export async function signIn(rawEmail: string, password: string, browserCreatorIds: string[]): Promise<Entered> {
  const email = normalizeEmail(rawEmail);
  const [row] = validEmail(email) ? await db.select().from(accounts).where(eq(accounts.email, email)) : [];
  // Sempre um PBKDF2 inteiro: o tempo da resposta não diz se o e-mail existe.
  decoyHash ??= hashPassword("decoy-password-not-used");
  const ok = await verifyPassword(password.slice(0, PASSWORD_MAX), row?.passwordHash ?? (await decoyHash));
  if (!row || !ok) throw new AuthError("E-mail ou senha não conferem.");
  await openSession(row.id);
  return { accountId: row.id, claimed: await claimCreators(row.id, browserCreatorIds) };
}

/** Sai neste navegador: apaga a sessão no banco e o cookie. */
export async function signOut(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token && /^[\w-]{43}$/.test(token)) {
    await db.delete(accountSessions).where(eq(accountSessions.id, await sha256(token)));
  }
  jar.delete(SESSION_COOKIE);
}

/** Troca a senha: confere a atual, grava a nova e fecha as outras sessões. */
export async function changePassword(current: string, next: string): Promise<void> {
  const id = await currentAccountId();
  if (!id) throw new AuthError("Entre na sua conta de novo.");
  const [row] = await db.select().from(accounts).where(eq(accounts.id, id));
  if (!row || !(await verifyPassword(current.slice(0, PASSWORD_MAX), row.passwordHash))) {
    throw new AuthError("A senha atual não confere.");
  }
  const problem = passwordProblem(next, row.email);
  if (problem) throw new AuthError(problem);
  await db
    .update(accounts)
    .set({ passwordHash: await hashPassword(next), updatedAt: new Date().toISOString() })
    .where(eq(accounts.id, id));
  await db.delete(accountSessions).where(eq(accountSessions.accountId, id));
  await openSession(id);
}

/** Fecha as sessões da conta em todos os aparelhos, inclusive este. */
export async function signOutEverywhere(): Promise<void> {
  const id = await currentAccountId();
  if (id) await db.delete(accountSessions).where(eq(accountSessions.accountId, id));
  (await cookies()).delete(SESSION_COOKIE);
}

/** Um endereço de volta seguro (só caminhos deste site). */
export function safeNext(raw: unknown, fallback = "/criador"): string {
  const s = typeof raw === "string" ? raw : "";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") && s.length < 300 ? s : fallback;
}
