/**
 * Regras puras do gêmeo digital da HeyGen (sem rede, para testar): em que
 * passo ele está e o que o painel mostra. O passo que pede uma ação da pessoa
 * (confirmar na HeyGen) vem antes do treino, que não pede nada.
 */

import type { TwinStatus } from "@/db/schema";
import type { TwinState } from "./heygen";

/** O link de consentimento da HeyGen vale 24 horas. */
export const TWIN_CONSENT_TTL_MS = 24 * 60 * 60 * 1000;

export function twinPhase(s: TwinState): TwinStatus {
  if (s.lookStatus === "failed" || s.consentStatus === "rejected") return "failed";
  if (s.consentStatus !== "accepted") return "consent";
  return s.lookStatus === "completed" ? "ready" : "training";
}

/** Mensagem de falha para a pessoa, sem o jargão da HeyGen. */
export function twinFailureMessage(s: TwinState): string {
  if (s.consentStatus === "rejected") {
    return "A HeyGen não aceitou o vídeo de confirmação. Peça um link novo e grave de novo, de frente e num lugar silencioso.";
  }
  return "A HeyGen não conseguiu treinar o avatar com esse vídeo. Grave de novo, falando de frente por pelo menos 20 segundos.";
}

export function consentLinkExpired(expiresAt: string | null, now = Date.now()): boolean {
  return !expiresAt || new Date(expiresAt).getTime() <= now;
}
