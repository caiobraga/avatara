/**
 * A foto que vira o rosto do avatar, tirada de um quadro da câmera. A Anam pede
 * uma foto quadrada de pelo menos 1152×1152, com a cabeça, os ombros e o peito
 * com folga em volta, rosto nítido e boca fechada
 * (https://anam.ai/docs/personas/avatars/custom-avatar-best-practices).
 * Aqui só há contas sobre pixels, sem DOM: o navegador escolhe o quadro mais
 * nítido de uma rajada, recorta o quadrado e confere a luz.
 */

/** Lado da foto enviada à Anam (o mínimo que ela pede). */
export const PORTRAIT_SIZE = 1152;
/** Abaixo disto (luminância média, 0 a 255), a foto sai escura e granulada. */
export const MIN_LUMINANCE = 70;
/** Acima disto, a foto sai estourada. */
export const MAX_LUMINANCE = 200;

/** Pixels RGBA, como ImageData. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** Luminância de cada pixel (Rec. 601), em tons de cinza. */
export function toGray(p: Pixels): Float32Array {
  const out = new Float32Array(p.width * p.height);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2];
  }
  return out;
}

/** Luminância média (0 a 255). */
export function meanLuminance(p: Pixels): number {
  const g = toGray(p);
  let sum = 0;
  for (const v of g) sum += v;
  return g.length ? sum / g.length : 0;
}

/**
 * Nitidez: a variância do laplaciano. Um quadro tremido ou fora de foco tem
 * bordas fracas e dá um número baixo. Só serve para comparar quadros da mesma
 * câmera, com o mesmo tamanho.
 */
export function sharpness(p: Pixels): number {
  const { width: w, height: h } = p;
  if (w < 3 || h < 3) return 0;
  const g = toGray(p);
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = g[i - w] + g[i + w] + g[i - 1] + g[i + 1] - 4 * g[i];
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/** O índice do quadro mais nítido; -1 sem quadros. */
export function sharpestIndex(scores: number[]): number {
  let best = -1;
  for (let i = 0; i < scores.length; i++) if (best < 0 || scores[i] > scores[best]) best = i;
  return best;
}

/**
 * O quadrado a recortar de um quadro w×h: o maior possível, no centro. É o
 * mesmo quadrado que a tela mostra (a prévia é quadrada, com object-cover).
 */
export function squareCrop(w: number, h: number): { x: number; y: number; size: number } {
  const size = Math.min(w, h);
  return { x: Math.round((w - size) / 2), y: Math.round((h - size) / 2), size };
}

/** O que dizer da luz do quadro, ou null se está boa. */
export function lightProblem(luminance: number): string | null {
  if (luminance < MIN_LUMINANCE) return "Está escuro: acenda uma luz de frente para o rosto.";
  if (luminance > MAX_LUMINANCE) return "Está claro demais: saia da luz direta.";
  return null;
}

/** Largura e altura de um PNG, lidas do cabeçalho IHDR; null se não é PNG. */
export function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  // Depois da assinatura: tamanho (4), "IHDR" (4), largura (4), altura (4), em big-endian.
  if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== "IHDR") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** A foto pode ir no modo "preserve" da Anam (PNG de exatamente PORTRAIT_SIZE)? */
export function fitsPreserve(type: string, bytes: Uint8Array): boolean {
  const d = type === "image/png" ? pngDimensions(bytes) : null;
  return Boolean(d && d.width === PORTRAIT_SIZE && d.height === PORTRAIT_SIZE);
}
