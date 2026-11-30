/**
 * Estúdio: as contas puras da gravação com a voz da própria pessoa e da edição
 * (sem navegador, testadas em tests/studio.test.ts). O desenho, o áudio e a
 * gravação estão em components/studio.
 */

import type { BubbleOptions } from "./presentation";

// ---------------------------------------------------------------- Áudio para a Anam

/** A Anam recebe PCM de 16 bits, mono. 24 kHz é a taxa nativa dela (sem reamostrar lá). */
export const PASSTHROUGH_RATE = 24_000;

/**
 * Reduz a taxa do microfone (44,1 ou 48 kHz) para outRate, pela média de cada
 * janela, e converte para inteiros de 16 bits. `carry` guarda a fração da janela
 * entre um pedaço e o próximo, para não perder amostras na emenda.
 */
export function downsampleToInt16(
  input: Float32Array,
  inRate: number,
  outRate: number,
  carry = { pos: 0 },
): Int16Array {
  const ratio = inRate / outRate;
  const out: number[] = [];
  let pos = carry.pos;
  while (pos + ratio <= input.length) {
    const start = Math.floor(pos);
    const end = Math.min(input.length, Math.floor(pos + ratio));
    let sum = 0;
    for (let i = start; i < end; i++) sum += input[i];
    const v = end > start ? sum / (end - start) : 0;
    const clamped = Math.max(-1, Math.min(1, v));
    out.push(clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff));
    pos += ratio;
  }
  carry.pos = pos - input.length;
  return Int16Array.from(out);
}

/** Volume (raiz da média dos quadrados) de um pedaço de áudio, de 0 a 1. */
export function rms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let s = 0;
  for (let i = 0; i < samples.length; i++) s += samples[i] * samples[i];
  return Math.sqrt(s / samples.length);
}

// ---------------------------------------------------------------- Sincronia da voz com a boca

/** Volume por janela de frameMs: o "desenho" da fala no tempo. */
export function envelope(samples: Float32Array, rate: number, frameMs = 10): Float32Array {
  const size = Math.max(1, Math.round((rate * frameMs) / 1000));
  const n = Math.floor(samples.length / size);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) out[f] = rms(samples.subarray(f * size, (f + 1) * size));
  return out;
}

/**
 * Onde `b` encaixa em `a`: a defasagem k (em janelas, de minLag a maxLag) em que
 * a[i] mais se parece com b[i + k], pela correlação de Pearson, e a força dessa
 * correlação (de -1 a 1). k > 0: o mesmo som aparece k janelas depois em `b`.
 */
export function alignEnvelopes(a: Float32Array, b: Float32Array, minLag: number, maxLag: number): { lag: number; score: number } {
  let best = { lag: 0, score: -Infinity };
  for (let k = minLag; k <= maxLag; k++) {
    const i0 = Math.max(0, -k);
    const i1 = Math.min(a.length, b.length - k);
    const n = i1 - i0;
    if (n < 50) continue;
    let sa = 0;
    let sb = 0;
    for (let i = i0; i < i1; i++) {
      sa += a[i];
      sb += b[i + k];
    }
    const ma = sa / n;
    const mb = sb / n;
    let cov = 0;
    let va = 0;
    let vb = 0;
    for (let i = i0; i < i1; i++) {
      const da = a[i] - ma;
      const db = b[i + k] - mb;
      cov += da * db;
      va += da * da;
      vb += db * db;
    }
    const score = va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0;
    if (score > best.score) best = { lag: k, score };
  }
  return best;
}

// ---------------------------------------------------------------- Linha do tempo (cortes)

export interface Segment {
  start: number;
  end: number;
  removed: boolean;
}

/** Toda a gravação como um trecho só, mantido. */
export function initialSegments(duration: number): Segment[] {
  return [{ start: 0, end: Math.max(0, duration), removed: false }];
}

/** Divide o trecho que contém t em dois (nada muda perto demais de uma borda). */
export function splitAt(segments: Segment[], t: number, minLen = 0.2): Segment[] {
  return segments.flatMap((s) =>
    t > s.start + minLen && t < s.end - minLen
      ? [
          { ...s, end: t },
          { ...s, start: t },
        ]
      : [s],
  );
}

/** Liga ou desliga a remoção de um trecho. Trechos vizinhos iguais continuam separados (dá para desfazer). */
export function toggleRemoved(segments: Segment[], index: number): Segment[] {
  return segments.map((s, i) => (i === index ? { ...s, removed: !s.removed } : s));
}

/** Os trechos mantidos, com vizinhos colados juntados. */
export function keptSegments(segments: Segment[]): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const s of segments) {
    if (s.removed || s.end <= s.start) continue;
    const last = out.at(-1);
    if (last && Math.abs(last.end - s.start) < 1e-6) last.end = s.end;
    else out.push({ start: s.start, end: s.end });
  }
  return out;
}

export function editedDuration(segments: Segment[]): number {
  return keptSegments(segments).reduce((s, k) => s + (k.end - k.start), 0);
}

/** Posição no vídeo editado (0 até editedDuration) → tempo da gravação original. */
export function editedToSource(segments: Segment[], t: number): number {
  const kept = keptSegments(segments);
  let acc = 0;
  for (const k of kept) {
    const len = k.end - k.start;
    if (t < acc + len) return k.start + Math.max(0, t - acc);
    acc += len;
  }
  return kept.at(-1)?.end ?? 0;
}

/** Tempo da gravação original → posição no vídeo editado (um ponto cortado cai no começo do próximo trecho). */
export function sourceToEdited(segments: Segment[], t: number): number {
  let acc = 0;
  for (const k of keptSegments(segments)) {
    if (t < k.start) return acc;
    if (t <= k.end) return acc + (t - k.start);
    acc += k.end - k.start;
  }
  return acc;
}

// ---------------------------------------------------------------- Áudio

/** Tratamento da voz (components/studio/audio-fx.ts). */
export interface AudioEnhance {
  /** Redução de ruído com IA (GTCRN ou RNNoise). */
  denoise: boolean;
  /** Compressor, presença, limitador e volume padrão. */
  polish: boolean;
}

/**
 * Silêncios longos na voz, para cortar: trechos em que o volume (envelope em
 * janelas de frameMs) fica abaixo do limiar por mais de minSilence segundos.
 * Cada corte deixa `margin` segundos de respiro nas pontas. Tempos em segundos,
 * a partir do começo do áudio.
 */
export function longSilences(
  env: Float32Array,
  frameMs: number,
  opts: { threshold?: number; minSilence?: number; margin?: number } = {},
): { start: number; end: number }[] {
  const frame = frameMs / 1000;
  // Limiar relativo: acima do ruído de fundo (percentil 10) e bem abaixo da fala típica (percentil 90).
  const sorted = Array.from(env).sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const threshold = opts.threshold ?? Math.min(Math.max(0.004, p10 * 2.5, p90 * 0.12), p90 * 0.4);
  const minSilence = opts.minSilence ?? 1.2;
  const margin = opts.margin ?? 0.3;
  const out: { start: number; end: number }[] = [];
  let runStart = -1;
  for (let i = 0; i <= env.length; i++) {
    const quiet = i < env.length && env[i] < threshold;
    if (quiet && runStart < 0) runStart = i;
    if (!quiet && runStart >= 0) {
      const start = runStart * frame;
      const end = i * frame;
      // O silêncio do começo e do fim também sai (com respiro só do lado da fala).
      const atStart = runStart === 0;
      const atEnd = i === env.length;
      if (end - start >= minSilence) {
        const s = atStart ? 0 : start + margin;
        const e = atEnd ? end : end - margin;
        if (e - s > 0.2) out.push({ start: s, end: e });
      }
      runStart = -1;
    }
  }
  return out;
}

/** Marca como cortados os intervalos dados (tempo de fonte), dividindo os trechos nas pontas. */
export function removeRanges(segments: Segment[], ranges: { start: number; end: number }[]): Segment[] {
  let segs = segments;
  for (const r of ranges) {
    segs = splitAt(splitAt(segs, r.start, 0.05), r.end, 0.05);
    segs = segs.map((s) => (s.start >= r.start - 1e-6 && s.end <= r.end + 1e-6 ? { ...s, removed: true } : s));
  }
  return segs;
}

// ---------------------------------------------------------------- Queda do avatar

/** Até quantos segundos antes da queda a voz do avatar pode ter ficado muda (a conexão trava antes de cair). */
export const AVATAR_STALL_SECONDS = 15;

/**
 * Onde (segundos no arquivo do avatar) a voz dele deixa de valer, quando a
 * conexão caiu em `lost` (segundos no arquivo). Antes de cair, a conexão trava e
 * o avatar fica mudo, mas o microfone tem a fala desse trecho: o corte vai para
 * logo depois do último som do avatar, no máximo AVATAR_STALL_SECONDS antes da queda.
 */
export function avatarVoiceCut(env: Float32Array, frameMs: number, lost: number): number {
  const frame = frameMs / 1000;
  const sorted = Array.from(env).sort((a, b) => a - b);
  const p90 = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  const threshold = Math.max(0.004, p90 * 0.12);
  const last = Math.min(env.length, Math.floor(lost / frame));
  const first = Math.max(0, Math.floor((lost - AVATAR_STALL_SECONDS) / frame));
  for (let i = last - 1; i >= first; i--) if (env[i] >= threshold) return Math.min(lost, (i + 1) * frame + 0.1);
  return Math.max(0, Math.min(lost, first * frame));
}

/** Duração da passagem de uma voz para a outra no ponto da queda (sem estalo). */
const STITCH_FADE_SECONDS = 0.05;

/**
 * A voz do avatar até `cut` e, dali em diante, a do microfone, no relógio do
 * arquivo do avatar: o som do microfone na posição q está no arquivo do avatar
 * em q + base (segundos). O microfone entra com o volume igualado ao da voz do
 * avatar antes do corte. As duas amostras na mesma taxa.
 */
export function stitchVoice(avatar: Float32Array, mic: Float32Array, rate: number, base: number, cut: number): Float32Array<ArrayBuffer> {
  const cutAt = Math.max(0, Math.min(avatar.length, Math.round(cut * rate)));
  const shift = Math.round(base * rate);
  const length = Math.max(cutAt, mic.length + shift);
  const micBefore = mic.subarray(Math.max(0, -shift), Math.max(0, Math.min(mic.length, cutAt - shift)));
  const a = rms(avatar.subarray(0, cutAt));
  const m = rms(micBefore);
  const gain = a > 0 && m > 0 ? Math.min(4, Math.max(0.25, a / m)) : 1;
  const fade = Math.round(STITCH_FADE_SECONDS * rate);
  const out = new Float32Array(length);
  out.set(avatar.subarray(0, cutAt));
  for (let i = cutAt; i < length; i++) {
    const q = i - shift;
    const v = q >= 0 && q < mic.length ? mic[q] * gain : 0;
    const k = i - cutAt;
    out[i] = k < fade && i < avatar.length ? (avatar[i] * (fade - k) + v * k) / fade : v;
  }
  return out;
}

// ---------------------------------------------------------------- Layout

export type AvatarBackground =
  | { kind: "original" }
  | { kind: "color"; color: string }
  | { kind: "blur" }
  | { kind: "gradient"; id: string }
  | { kind: "image"; url: string };

export const BACKGROUND_COLORS = ["#f5f5f4", "#1c1917", "#dbeafe", "#fce7f3", "#dcfce7", "#4c5ce8"] as const;
/** Fundos prontos (desenhados no canvas, sem arquivo). */
export const BACKGROUND_GRADIENTS: { id: string; label: string; stops: [string, string] }[] = [
  { id: "lilas", label: "Lilás", stops: ["#dbe4ff", "#f3d9fa"] },
  { id: "por-do-sol", label: "Pôr do sol", stops: ["#fed7aa", "#fda4af"] },
  { id: "oceano", label: "Oceano", stops: ["#bae6fd", "#6366f1"] },
  { id: "noite", label: "Noite", stops: ["#0f172a", "#334155"] },
];

/** Fundos em foto, como os de uma chamada de vídeo (gerados por IA, em public/studio/fundos). */
export const BACKGROUND_IMAGES: { id: string; label: string }[] = [
  { id: "escritorio", label: "Escritório" },
  { id: "sala", label: "Sala" },
  { id: "estante", label: "Estante" },
  { id: "cafe", label: "Café" },
  { id: "plantas", label: "Plantas" },
  { id: "podcast", label: "Estúdio" },
  { id: "cozinha", label: "Cozinha" },
  { id: "loja", label: "Loja" },
];

export function backgroundImageUrl(id: string, mini = false): string {
  return `/studio/fundos/${id}${mini ? "-mini" : ""}.jpg`;
}

/** Um fundo que pode ser guardado para a próxima visita (uma imagem enviada é local da aba e não volta). */
export function isPersistentBackground(bg: AvatarBackground): boolean {
  return bg.kind !== "image" || bg.url.startsWith("/studio/fundos/");
}

export interface StudioLayout extends BubbleOptions {
  background: AvatarBackground;
  /** Mostra o avatar no vídeo (desligado: só a tela e a voz). */
  showAvatar: boolean;
}

/** "#fff" ou "#4c5ce8": cor que o input type=color aceita. */
export function isHexColor(v: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(v);
}
