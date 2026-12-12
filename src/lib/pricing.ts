import { intEnv } from "./env";

/**
 * Cobrança por minuto de vídeo do avatar (gravado ou ao vivo, o mesmo minuto).
 * O preço tem duas partes:
 * - minuto de plataforma: quase o nosso custo (Anam + IA), todo mundo paga;
 * - licença de imagem: o preço por minuto que o criador define. Só entra quando
 *   alguém usa o rosto de outra pessoa, e vai inteira para o criador (sem corte).
 * Só cálculo, sem banco. Os valores vêm do ambiente do servidor
 * (PLATFORM_MINUTE_CENTS): calcule no servidor e mande o
 * resultado pronto para o navegador.
 */

/** Minuto de plataforma em centavos (R$ 0,99): perto do custo de R$ 0,80 a R$ 0,95. */
export function platformMinuteCents(): number {
  const n = intEnv("PLATFORM_MINUTE_CENTS", 99);
  return n > 0 && n <= 10_000 ? n : 99;
}

/** Piso de uma cobrança Pix: um vídeo de 1 minuto para si mesmo não vira um Pix de centavos. */
export const MIN_CHARGE_CENTS = 100;

/** Licença por minuto que o criador pode pedir: de R$ 1,00 a R$ 100,00. */
export const LICENSE_MINUTE_MIN_CENTS = 100;
export const LICENSE_MINUTE_MAX_CENTS = 100_00;
/** Licença de quem não definiu outra (criadores antigos e o formulário vazio). */
export const DEFAULT_LICENSE_MINUTE_CENTS = 500;

/** Pacotes de minutos ao vivo que a loja ou o criador compram. */
export const LIVE_MINUTE_OPTIONS = [15, 30, 60, 120] as const;
export type LiveMinutes = (typeof LIVE_MINUTE_OPTIONS)[number];
export const isLiveMinutes = (n: number): n is LiveMinutes => (LIVE_MINUTE_OPTIONS as readonly number[]).includes(n);

/** O avatar fala cerca de 2,5 palavras por segundo (150 por minuto). */
const WORDS_PER_SECOND = 2.5;

/** Segundos que a fala leva, pelo número de palavras (no mínimo 5 s). */
export function speechSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(5, Math.round(words / WORDS_PER_SECOND));
}

/** Minutos cobrados de um vídeo gravado: a duração da fala, arredondada para cima (no mínimo 1). */
export function videoMinutes(text: string): number {
  return Math.max(1, Math.ceil(speechSeconds(text) / 60));
}

/** Minutos grátis por mês para cada avatar, nos vídeos que o criador faz de si mesmo (uso próprio). */
export const FREE_SELF_MINUTES_PER_MONTH = 3;

export interface Quote {
  minutes: number;
  /** Minutos que saíram dos grátis do mês (só no uso próprio); não entram no preço. */
  freeMinutes: number;
  /** Total que a pessoa paga no Pix. */
  amountCents: number;
  /** Minutos de plataforma (minutos × minuto de plataforma), antes do piso. */
  platformMinutesCents: number;
  /** Licença inteira (minutos × licença por minuto); zero no uso próprio. */
  licenseCents: number;
  /** O que fica com a plataforma: os minutos de plataforma (+ o piso, se houver). */
  platformFeeCents: number;
  /** O que vai para o criador: a licença inteira. */
  creatorShareCents: number;
}

/**
 * Preço de `minutes` minutos do avatar. No uso próprio (`selfUse`), o criador
 * paga só o minuto de plataforma: não há licença nem repasse para ele mesmo.
 */
export function quote(input: {
  minutes: number;
  licenseMinuteCents: number;
  selfUse: boolean;
  minuteCents?: number;
  /** Minutos grátis que ainda restam no mês (uso próprio); cobre o começo do vídeo. */
  freeMinutesLeft?: number;
}): Quote {
  const minutes = Math.max(1, Math.floor(input.minutes));
  const freeMinutes = input.selfUse ? Math.min(minutes, Math.max(0, Math.floor(input.freeMinutesLeft ?? 0))) : 0;
  const platformMinutesCents = (minutes - freeMinutes) * (input.minuteCents ?? platformMinuteCents());
  const licenseCents = input.selfUse ? 0 : minutes * input.licenseMinuteCents;
  const creatorShareCents = licenseCents;
  const total = platformMinutesCents + licenseCents;
  // Todo grátis: nada a pagar, nem o piso. Com alguma parte paga, vale o piso do Pix.
  const amountCents = total === 0 ? 0 : Math.max(MIN_CHARGE_CENTS, total);
  return {
    minutes,
    freeMinutes,
    amountCents,
    platformMinutesCents,
    licenseCents,
    platformFeeCents: amountCents - creatorShareCents,
    creatorShareCents,
  };
}

/** "1 minuto", "30 minutos", "2 h". */
export function formatMinutes(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} h`;
  return minutes === 1 ? "1 minuto" : `${minutes} minutos`;
}
