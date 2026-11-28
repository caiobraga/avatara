import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { usage } from "@/db/schema";
import { todayISO } from "./dates";

/**
 * Tetos de uso para a demo pública (sem login): um teto global por dia e um
 * teto por IP. O IP nunca é gravado: só um hash com sal.
 */

export class QuotaError extends Error {}

export type QuotaKind = "script" | "video" | "chat" | "live";

function intEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

export const LIMITS: Record<QuotaKind, { global: number; perIp: number }> = {
  script: { global: intEnv("SCRIPT_DAILY_LIMIT", 100), perIp: intEnv("SCRIPT_PER_IP_DAILY", 8) },
  video: { global: intEnv("VIDEO_DAILY_LIMIT", 20), perIp: intEnv("VIDEO_PER_IP_DAILY", 3) },
  chat: { global: intEnv("CHAT_DAILY_LIMIT", 2000), perIp: intEnv("CHAT_PER_IP_DAILY", 60) },
  // Sessões de vídeo ao vivo (Anam, cobradas por segundo).
  live: { global: intEnv("LIVE_DAILY_LIMIT", 150), perIp: intEnv("LIVE_PER_IP_DAILY", 6) },
};

const MESSAGES: Record<QuotaKind, string> = {
  script: "Limite de roteiros de hoje atingido nesta demo. Volte amanhã!",
  video: "Limite de vídeos de hoje atingido nesta demo.",
  chat: "Os avatares já conversaram muito hoje nesta demo. Volte amanhã!",
  live: "Limite de lives em vídeo de hoje atingido. A conversa segue com voz e legenda.",
};

/** Hash do IP de quem chamou (ou null fora de uma requisição). */
export async function callerKey(): Promise<string | null> {
  try {
    const h = await headers();
    // cf-connecting-ip vem da Cloudflare e não pode ser forjado pelo visitante
    // (o x-forwarded-for pode).
    const ip = h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? "local";
    const salt = process.env.IP_HASH_SALT || "avatara-dev-salt";
    return crypto.createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 24);
  } catch {
    return null;
  }
}

async function bump(key: string): Promise<number> {
  const [row] = await db
    .insert(usage)
    .values({ key, count: 1 })
    .onConflictDoUpdate({ target: usage.key, set: { count: sql`${usage.count} + 1` } })
    .returning();
  return row.count;
}

/** Conta uma chamada paga. Lança QuotaError se passar de um teto. */
export async function takeQuota(kind: QuotaKind, ipKey?: string | null): Promise<void> {
  const day = todayISO();
  const limit = LIMITS[kind];
  const ip = ipKey === undefined ? await callerKey() : ipKey;
  if (ip && (await bump(`${kind}:ip:${ip}:${day}`)) > limit.perIp) {
    throw new QuotaError(MESSAGES[kind]);
  }
  if ((await bump(`${kind}:${day}`)) > limit.global) throw new QuotaError(MESSAGES[kind]);
}

/** Taxa da plataforma em pontos-base (2000 = 20%), validada. */
export function platformFeeBps(): number {
  const n = intEnv("PLATFORM_FEE_BPS", 2000);
  return n <= 10_000 ? n : 2000;
}
