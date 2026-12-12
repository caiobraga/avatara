import crypto from "node:crypto";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { usage } from "@/db/schema";
import { todayISO } from "./dates";
import { intEnv } from "./env";

/**
 * Tetos de uso para a demo pública (sem login): um teto global por dia e um
 * teto por IP. O IP nunca é gravado: só um HMAC com sal secreto.
 */

export class QuotaError extends Error {}

export type QuotaKind =
  | "script"
  | "video"
  | "chat"
  | "live"
  | "avatar"
  | "paidLive"
  | "paidLiveChat"
  | "liveOrder"
  | "fullBody"
  | "fullBodyScene"
  | "look"
  | "login"
  | "voice";

export const LIMITS: Record<QuotaKind, { global: number; perIp: number }> = {
  script: { global: intEnv("SCRIPT_DAILY_LIMIT", 100), perIp: intEnv("SCRIPT_PER_IP_DAILY", 8) },
  video: { global: intEnv("VIDEO_DAILY_LIMIT", 20), perIp: intEnv("VIDEO_PER_IP_DAILY", 3) },
  chat: { global: intEnv("CHAT_DAILY_LIMIT", 2000), perIp: intEnv("CHAT_PER_IP_DAILY", 60) },
  // Sessões de vídeo ao vivo (Anam, cobradas por segundo). O AnamStage fecha a sessão
  // após 90 s parado e ao esconder a aba, e cada reabertura conta: o teto por rede é
  // folgado, e o custo fica no teto global e nos 300 s por sessão.
  live: { global: intEnv("LIVE_DAILY_LIMIT", 150), perIp: intEnv("LIVE_PER_IP_DAILY", 20) },
  // Avatares novos a partir da foto do criador (cada um é pago na Anam).
  avatar: { global: intEnv("AVATAR_DAILY_LIMIT", 20), perIp: intEnv("AVATAR_PER_IP_DAILY", 2) },
  // Live paga por minuto (lib/live.ts): aberturas de sessão. Os minutos já são pagos (e
  // reservados a cada abertura); o teto protege o plano da Anam de um abuso.
  paidLive: { global: intEnv("PAID_LIVE_DAILY_LIMIT", 1000), perIp: intEnv("PAID_LIVE_PER_IP_DAILY", 200) },
  // Perguntas de uma live paga no ar (cada uma é um turno do Claude). Separadas das
  // aberturas: um chat agitado não impede a live de voltar ao ar.
  paidLiveChat: { global: intEnv("PAID_LIVE_CHAT_DAILY_LIMIT", 3000), perIp: intEnv("PAID_LIVE_CHAT_PER_IP_DAILY", 600) },
  // Pedidos de live novos: cada um cria uma cobrança Pix.
  liveOrder: { global: intEnv("LIVE_ORDER_DAILY_LIMIT", 200), perIp: intEnv("LIVE_ORDER_PER_IP_DAILY", 10) },
  // Vídeos de corpo inteiro (OmniHuman ou Kling na fal, US$ 0,16 ou 0,056 por segundo): já pagos, mas caros.
  fullBody: { global: intEnv("FULL_BODY_DAILY_LIMIT", 20), perIp: intEnv("FULL_BODY_PER_IP_DAILY", 5) },
  // Cenas com o produto na mão (edição de imagem na fal): uma por Pix, mais as que o criador pede de novo.
  fullBodyScene: { global: intEnv("FULL_BODY_SCENE_DAILY_LIMIT", 100), perIp: intEnv("FULL_BODY_SCENE_PER_IP_DAILY", 10) },
  // Prévias de visual novo do avatar (edição de imagem na fal, lib/look.ts).
  look: { global: intEnv("LOOK_DAILY_LIMIT", 60), perIp: intEnv("LOOK_PER_IP_DAILY", 8) },
  // Tentativas de entrar ou criar conta (lib/auth.ts): freia quem tenta adivinhar senhas.
  login: { global: intEnv("LOGIN_DAILY_LIMIT", 5000), perIp: intEnv("LOGIN_PER_IP_DAILY", 40) },
  // Clones da voz do criador (lib/voice.ts): Anam e MiniMax na fal (US$ 1,50 cada).
  voice: { global: intEnv("VOICE_DAILY_LIMIT", 40), perIp: intEnv("VOICE_PER_IP_DAILY", 4) },
};

const MESSAGES: Record<QuotaKind, string> = {
  script: "Limite de roteiros de hoje atingido nesta demo. Volte amanhã!",
  video: "Limite de vídeos de hoje atingido nesta demo.",
  chat: "Os avatares já conversaram muito hoje nesta demo. Volte amanhã!",
  live: "Limite de lives em vídeo de hoje atingido. A conversa segue com voz e legenda.",
  avatar: "Limite de avatares novos de hoje atingido nesta demo. Volte amanhã!",
  paidLive: "Limite de lives pagas de hoje atingido. Os minutos que sobraram continuam no seu pedido.",
  paidLiveChat: "Limite de perguntas das lives de hoje atingido. Os minutos que sobraram continuam no seu pedido.",
  liveOrder: "Limite de pedidos de live de hoje atingido nesta demo. Volte amanhã!",
  fullBody: "Limite de vídeos de corpo inteiro de hoje atingido. O pedido segue pago e aprovado: tente amanhã.",
  fullBodyScene: "Limite de cenas com o produto de hoje atingido. Tente de novo amanhã.",
  look: "Limite de prévias de visual de hoje atingido. Tente de novo amanhã.",
  login: "Muitas tentativas de entrar hoje. Tente de novo amanhã.",
  voice: "Limite de clones de voz de hoje atingido. Tente de novo amanhã.",
};

/**
 * Teto por IP: quem testa na mesma rede (ex.: o júri num mesmo Wi-Fi) divide o
 * limite, e a mensagem diz isso. Na live, a conversa segue com voz e legenda.
 */
const PER_IP_NOTE = "Limite desta rede atingido hoje nesta demo.";
const PER_IP_MESSAGES: Record<QuotaKind, string> = {
  script: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  video: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  chat: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  live: `${PER_IP_NOTE} A conversa segue com voz e legenda.`,
  avatar: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  paidLive: "Limite desta rede atingido hoje. Os minutos que sobraram continuam no seu pedido.",
  paidLiveChat: "Limite de perguntas desta rede atingido hoje. Os minutos que sobraram continuam no seu pedido.",
  liveOrder: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  fullBody: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  fullBodyScene: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  look: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
  login: "Muitas tentativas de entrar desta rede hoje. Tente de novo amanhã.",
  voice: `${PER_IP_NOTE} Tente de outra conexão ou volte amanhã.`,
};

/** IPv6 conta pelo prefixo /64 (uma conexão inteira); IPv4 fica como está. */
export function ipBucket(raw: string): string {
  const ip = raw.split("%")[0].toLowerCase();
  if (!ip.includes(":")) return ip;
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
  if (v4) return v4[1];
  const [head, tail = ""] = ip.split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b] : a;
  return `${full
    .slice(0, 4)
    .map((x) => x.padStart(4, "0"))
    .join(":")}::/64`;
}

const DEV_SALT = "avatara-dev-salt";
let warnedNoSalt = false;

/**
 * Segredo do servidor (IP_HASH_SALT). Em produção sem ele, devolve null e avisa
 * uma vez no log; fora de produção, usa o sal de desenvolvimento.
 */
export function serverSecret(): string | null {
  const salt = process.env.IP_HASH_SALT;
  if (salt) return salt;
  if (process.env.NODE_ENV !== "production") return DEV_SALT;
  if (!warnedNoSalt) {
    warnedNoSalt = true;
    console.error(JSON.stringify({ event: "guard.salt_missing" }));
  }
  return null;
}

/** Sal do hash do IP: sem segredo em produção, os tetos continuam valendo com o sal padrão. */
function ipSalt(): string {
  return serverSecret() ?? DEV_SALT;
}

/** Só a própria página pode pedir: um POST de outro site (text/plain, no-cors) não gasta cota. */
export function rejectCrossSite(request: Request): Response | null {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return Response.json({ error: "Origem não permitida." }, { status: 403 });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Pedido inválido." }, { status: 415 });
  }
  return null;
}

/** HMAC do IP (IPv6 por /64) de quem chamou, ou null fora de uma requisição. */
export async function callerKey(): Promise<string | null> {
  try {
    const h = await headers();
    // cf-connecting-ip vem da Cloudflare e não pode ser forjado pelo visitante
    // (o x-forwarded-for pode).
    const ip = h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? "local";
    return crypto.createHmac("sha256", ipSalt()).update(ipBucket(ip)).digest("hex").slice(0, 24);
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

/** Tira uma unidade de cada chave, sem ficar abaixo de zero. */
async function unbump(keys: string[]): Promise<void> {
  for (const key of keys) {
    await db
      .update(usage)
      .set({ count: sql`max(${usage.count} - 1, 0)` })
      .where(eq(usage.key, key));
  }
}

/** Dia da última limpeza das chaves antigas de usage, neste isolate. */
let sweptDay = "";

/**
 * Uma vez por dia (por isolate), apaga as chaves de dias anteriores: todas
 * terminam em `:YYYY-MM-DD` (todayISO). Roda em segundo plano; fora do Workers
 * (sem waitUntil), não faz nada, e uma falha só vai para o log.
 */
function sweepOldUsage(day: string): void {
  if (sweptDay === day) return;
  sweptDay = day;
  try {
    const { ctx } = getCloudflareContext();
    const job = db
      .delete(usage)
      .where(sql`substr(${usage.key}, -10) < ${day}`)
      .catch((err) => console.error(JSON.stringify({ event: "usage.sweep_failed", error: String(err) })));
    ctx.waitUntil(job);
  } catch {
    // Fora de uma requisição do Workers: sem limpeza neste isolate hoje.
  }
}

/** Conta uma chamada paga. Lança QuotaError se passar de um teto; a chamada recusada não conta. */
export async function takeQuota(kind: QuotaKind, ipKey?: string | null): Promise<void> {
  const day = todayISO();
  sweepOldUsage(day);
  const limit = LIMITS[kind];
  const ip = ipKey === undefined ? await callerKey() : ipKey;
  const ipCounter = ip ? `${kind}:ip:${ip}:${day}` : null;
  // Recusada, a chamada desfaz o +1: os contadores voltam para o que eram.
  if (ipCounter && (await bump(ipCounter)) > limit.perIp) {
    await unbump([ipCounter]);
    throw new QuotaError(PER_IP_MESSAGES[kind]);
  }
  const globalCounter = `${kind}:${day}`;
  if ((await bump(globalCounter)) > limit.global) {
    await unbump(ipCounter ? [globalCounter, ipCounter] : [globalCounter]);
    throw new QuotaError(MESSAGES[kind]);
  }
}

/**
 * Devolve uma unidade da cota quando a chamada paga não aconteceu (ex.: a Anam
 * recusou a sessão). Mesmas chaves de takeQuota; nunca fica abaixo de zero.
 */
export async function refundQuota(kind: QuotaKind, ipKey?: string | null): Promise<void> {
  const day = todayISO();
  const ip = ipKey === undefined ? await callerKey() : ipKey;
  const keys = ip ? [`${kind}:${day}`, `${kind}:ip:${ip}:${day}`] : [`${kind}:${day}`];
  await unbump(keys);
}

/**
 * Freio de rajada (binding CHAT_LIMITER, sem custo em D1). Sem o binding (fora
 * do Workers) ou com falha dele, deixa passar: o teto diário em D1 continua.
 */
export async function withinBurstLimit(key: string): Promise<boolean> {
  try {
    const { success } = await getCloudflareContext().env.CHAT_LIMITER.limit({ key });
    return success;
  } catch {
    return true;
  }
}
