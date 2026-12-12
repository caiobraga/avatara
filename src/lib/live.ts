/**
 * Live paga por minuto: um pedido "live" aprovado libera um pacote de minutos.
 *
 * A medição não confia no navegador. Ao abrir uma sessão, o servidor reserva o
 * tempo dela inteiro (o que resta, até LIVE_SESSION_MAX_SECONDS) e a Anam
 * recebe essa reserva como teto da sessão. Ao fechar, o servidor pergunta à
 * Anam quanto a sessão durou (pelo rótulo do token), encerra a sessão se ela
 * ainda estiver no ar e devolve ao pacote só o que não foi usado. Uma aba que
 * some, ou que não manda as batidas, paga a reserva até a próxima abertura
 * acertar a conta. Só uma sessão por live fica aberta por vez. Só no servidor.
 */

import crypto from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { orders, type Order } from "@/db/schema";
import { AnamError, createSessionToken, findSessionsByLabel, stopSession, type AnamSession } from "./anam";
import { intEnv } from "./env";
import { getOrder, hasLiveVideo, type OrderView } from "./market";

/** De quanto em quanto tempo a aba da live avisa que segue no ar. */
export const LIVE_TICK_SECONDS = 15;
/** Sem sinal da aba por este tempo, a sessão aberta é dada como abandonada. */
const STALE_SESSION_SECONDS = 45;
/** O token da Anam vale 120 s: até lá, uma sessão que ainda não apareceu pode abrir. */
const TOKEN_GRACE_SECONDS = 130;
/** Teto de uma sessão de "Gravar ao vivo" (a gravação guardada vai até 5 minutos). */
export const LIVE_RECORD_SESSION_SECONDS = 300;
/** A Anam não abre sessões mais curtas que isto. */
export const LIVE_MIN_START_SECONDS = 30;

/** Duração máxima de uma sessão da Anam (o plano Explorer aceita 10 min; o Growth, 2 h). */
function sessionMaxSeconds(): number {
  return Math.max(60, intEnv("LIVE_SESSION_MAX_SECONDS", 600));
}

export class LiveError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type LiveCounters = Pick<Order, "billedMinutes" | "liveUsedSeconds">;
type LiveSession = Pick<Order, "liveSessionLabel" | "liveSessionStartedAt" | "liveSessionReservedSeconds">;

/** Segundos do pacote que restam fora da sessão aberta (a reserva dela já foi descontada). */
export function remainingSeconds(o: LiveCounters): number {
  return Math.max(0, o.billedMinutes * 60 - o.liveUsedSeconds);
}

function secondsSince(iso: string | null, now: Date): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const s = (now.getTime() - new Date(iso).getTime()) / 1000;
  return Number.isFinite(s) ? Math.max(0, s) : Number.POSITIVE_INFINITY;
}

/** Tempo que resta para a tela: o que está fora da sessão mais o que a reserva ainda não gastou. */
export function displayRemaining(o: LiveCounters & LiveSession, now: Date): number {
  const base = remainingSeconds(o);
  if (!o.liveSessionLabel) return base;
  const spent = Math.floor(secondsSince(o.liveSessionStartedAt, now));
  return base + Math.max(0, o.liveSessionReservedSeconds - (Number.isFinite(spent) ? spent : o.liveSessionReservedSeconds));
}

/** Segundos que as sessões da Anam usaram (as ainda ativas contam até agora). */
export function anamUsedSeconds(sessions: Pick<AnamSession, "startTime" | "endTime" | "sessionLengthMs">[], now: Date): number {
  let total = 0;
  for (const s of sessions) {
    if (typeof s.sessionLengthMs === "number") total += Math.ceil(s.sessionLengthMs / 1000);
    else if (s.startTime) {
      const end = s.endTime ? new Date(s.endTime) : now;
      const len = Math.ceil((end.getTime() - new Date(s.startTime).getTime()) / 1000);
      if (Number.isFinite(len)) total += Math.max(0, len);
    }
  }
  return total;
}

/** Quanto da reserva de uma sessão volta ao pacote, pelo que a Anam mediu. */
export function sessionRefund(
  reserved: number,
  sessions: Pick<AnamSession, "startTime" | "endTime" | "sessionLengthMs">[],
  now: Date,
): number {
  return reserved - Math.min(reserved, anamUsedSeconds(sessions, now));
}

/** Por que esta live não pode ficar no ar agora (licença, consentimento, rosto), ou null. */
export function liveBlockReason(order: OrderView): string | null {
  if (order.status !== "ready") return "Esta live ainda não foi liberada: falta o Pix ou a aprovação do criador.";
  const c = order.creator;
  if (!c.licenseActive || c.consentStatus !== "accepted") return "O criador pausou a licença deste avatar.";
  if (!hasLiveVideo(c)) return "Este avatar ainda não tem o rosto realista ao vivo.";
  return null;
}

/** A live está no ar agora (uma sessão aberta e nada que a bloqueie)? */
export function liveOnAir(order: OrderView): boolean {
  return order.kind === "live" && Boolean(order.liveSessionLabel) && !liveBlockReason(order);
}

function log(event: string, data: Record<string, unknown>) {
  console.log(JSON.stringify({ event, ...data }));
}

/**
 * Fecha a conta da sessão aberta com o que a Anam mediu: encerra a sessão se
 * ainda estiver no ar e devolve ao pacote a parte da reserva que não foi usada.
 * Devolve false quando ainda não dá para fechar (a Anam não respondeu, ou o
 * token pode ser usado ainda); a reserva fica cobrada até a próxima tentativa.
 */
async function settleSession(orderId: string, s: LiveSession, now: Date): Promise<boolean> {
  const label = s.liveSessionLabel;
  if (!label) return true;
  let sessions: AnamSession[];
  try {
    sessions = await findSessionsByLabel(label);
    if (sessions.length === 0 && secondsSince(s.liveSessionStartedAt, now) < TOKEN_GRACE_SECONDS) return false;
    for (const a of sessions) if (!a.endTime) await stopSession(a.id);
  } catch (err) {
    log("live.settle_pending", { orderId, error: String(err) });
    return false;
  }
  const reserved = s.liveSessionReservedSeconds;
  const refund = sessionRefund(reserved, sessions, now);
  // O rótulo na condição: só uma chamada acerta a conta desta sessão.
  const done = await db
    .update(orders)
    .set({
      liveUsedSeconds: sql`${orders.liveUsedSeconds} - ${refund}`,
      liveSessionLabel: null,
      liveSessionStartedAt: null,
      liveSessionReservedSeconds: 0,
      liveTickAt: null,
    })
    .where(and(eq(orders.id, orderId), eq(orders.liveSessionLabel, label)))
    .returning({ id: orders.id });
  if (done.length) log("live.settled", { orderId, reserved, used: reserved - refund, sessions: sessions.length });
  return true;
}

/**
 * Sinal de vida da aba que está no ar. `close`: a aba saiu do ar, e o servidor
 * fecha a conta da sessão. Se a licença foi pausada ou o pedido mudou, a
 * sessão é encerrada pelo servidor e a resposta traz `stop` com o motivo.
 */
/** Pedidos com minutos medidos pela sessão da Anam: a live e "Gravar ao vivo com o meu avatar". */
export function hasLiveMinutes(o: Pick<Order, "kind" | "format">): boolean {
  return o.kind === "live" || o.format === "live_record";
}

export async function tickLive(orderId: string, close = false): Promise<{ remaining: number; stop?: string }> {
  const order = await getOrder(orderId);
  if (!order || !hasLiveMinutes(order)) throw new LiveError("Live não encontrada.", 404);
  const now = new Date();
  const blocked = liveBlockReason(order) ?? undefined;
  if (!order.liveSessionLabel) return { remaining: remainingSeconds(order), stop: blocked };
  if (close || blocked) {
    await settleSession(orderId, order, now);
    const after = await getOrder(orderId);
    return { remaining: after ? displayRemaining(after, now) : 0, stop: blocked };
  }
  await db
    .update(orders)
    .set({ liveTickAt: now.toISOString() })
    .where(and(eq(orders.id, orderId), eq(orders.liveSessionLabel, order.liveSessionLabel)));
  return { remaining: displayRemaining(order, now) };
}

/**
 * Abre a sessão da Anam de uma live paga: fecha a conta de uma sessão
 * abandonada, reserva o tempo da nova e devolve o token com a reserva como teto.
 * Na gravação do Estúdio (`live_record`), `script` abre o avatar com a voz dele
 * (o roteiro vai por `talk`); sem ele, em áudio direto (a voz do microfone).
 */
export async function startLiveSession(
  orderId: string,
  opts: { script?: boolean } = {},
): Promise<{ sessionToken: string; remaining: number }> {
  let order = await getOrder(orderId);
  if (!order || !hasLiveMinutes(order)) throw new LiveError("Live não encontrada.", 404);
  const blocked = liveBlockReason(order);
  if (blocked) throw new LiveError(blocked, 409);
  const now = new Date();

  if (order.liveSessionLabel) {
    // Outra aba está no ar: não abre uma segunda sessão em paralelo.
    if (secondsSince(order.liveTickAt ?? order.liveSessionStartedAt, now) < STALE_SESSION_SECONDS) {
      throw new LiveError("A live já está no ar em outra aba. Tire do ar lá primeiro.", 409);
    }
    if (!(await settleSession(orderId, order, now))) {
      throw new LiveError("A sessão anterior ainda está fechando. Tente de novo em alguns segundos.", 503);
    }
    order = await getOrder(orderId);
    if (!order) throw new LiveError("Live não encontrada.", 404);
  }

  const remaining = remainingSeconds(order);
  if (remaining <= 0) throw new LiveError("Os minutos desta live acabaram.", 409);
  if (remaining < LIVE_MIN_START_SECONDS) {
    throw new LiveError("Restam menos de 30 segundos: não dá para abrir outra sessão.", 409);
  }
  // Gravar no Estúdio: cada sessão vira uma gravação, que vai até 5 minutos.
  const recording = order.format === "live_record";
  const passthrough = recording && !opts.script;
  const reserve = Math.min(remaining, recording ? LIVE_RECORD_SESSION_SECONDS : sessionMaxSeconds());
  const label = `avatara-live-${crypto.randomUUID()}`;
  // Reserva com compare-and-set: duas aberturas juntas não reservam duas vezes.
  const reserved = await db
    .update(orders)
    .set({
      liveUsedSeconds: sql`${orders.liveUsedSeconds} + ${reserve}`,
      liveSessionLabel: label,
      liveSessionStartedAt: now.toISOString(),
      liveSessionReservedSeconds: reserve,
      liveTickAt: now.toISOString(),
    })
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.status, "ready"),
        isNull(orders.liveSessionLabel),
        eq(orders.liveUsedSeconds, order.liveUsedSeconds),
      ),
    )
    .returning({ id: orders.id });
  if (reserved.length === 0) throw new LiveError("A live já está no ar em outra aba.", 409);

  const c = order.creator;
  try {
    const sessionToken = await createSessionToken({
      name: c.name,
      avatarId: c.anamAvatarId!,
      ...(passthrough ? { passthrough: true } : { voiceId: c.anamVoiceId! }),
      maxSessionSeconds: reserve,
      clientLabel: label,
      maxSessions: 1,
    });
    log("live.session_started", { orderId, reserve });
    return { sessionToken, remaining };
  } catch (err) {
    // Sem token, nenhuma sessão abriu: devolve a reserva inteira.
    await db
      .update(orders)
      .set({
        liveUsedSeconds: sql`${orders.liveUsedSeconds} - ${reserve}`,
        liveSessionLabel: null,
        liveSessionStartedAt: null,
        liveSessionReservedSeconds: 0,
        liveTickAt: null,
      })
      .where(and(eq(orders.id, orderId), eq(orders.liveSessionLabel, label)));
    console.error(JSON.stringify({ event: "live.session_failed", orderId, error: String(err) }));
    const busy = err instanceof AnamError && err.status === 429;
    throw new LiveError(
      busy ? "Os avatares estão ocupados agora. Tente em alguns minutos." : "Não deu para abrir o avatar agora.",
      busy ? 429 : 502,
    );
  }
}
