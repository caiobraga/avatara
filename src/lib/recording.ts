/**
 * Gravação de apresentação: a tela compartilhada com o avatar do criador por
 * cima (picture-in-picture), num único arquivo de vídeo. Aqui ficam só as contas
 * puras (roteiro, posição do avatar, formato e nome do arquivo), testadas sem
 * navegador. O desenho e a gravação estão em components/recorder.
 */

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type BubbleSize = "S" | "M" | "L";
export type BubbleShape = "rect" | "circle";

export interface BubbleOptions {
  corner: Corner;
  size: BubbleSize;
  shape: BubbleShape;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Raio dos cantos (no círculo, metade do lado). */
  r: number;
}

/** Padrão: canto inferior direito, tamanho médio, retângulo em pé (como uma câmera de Loom, mas em 3:4). */
export const DEFAULT_BUBBLE: BubbleOptions = { corner: "bottom-right", size: "M", shape: "rect" };

/** Altura do avatar em relação à altura do vídeo. */
const BUBBLE_HEIGHT: Record<BubbleSize, number> = { S: 0.3, M: 0.4, L: 0.52 };
/** O círculo mostra só o rosto: fica menor que o retângulo do mesmo tamanho. */
const CIRCLE_SCALE = 0.75;
/** Espaço entre o avatar e a borda do vídeo, em relação à altura. */
const MARGIN = 0.03;

/** O vídeo sai no tamanho da tela compartilhada, até 1920 px de largura, sempre com lados pares (H.264). */
export function outputSize(width: number, height: number, maxWidth = 1920): { width: number; height: number } {
  const w = Math.max(2, width || 1280);
  const h = Math.max(2, height || 720);
  const scale = Math.min(1, maxWidth / w);
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(w), height: even(h) };
}

/** Onde o avatar fica dentro do quadro de width × height. */
export function bubbleRect(width: number, height: number, opts: BubbleOptions): Rect {
  const margin = Math.round(height * MARGIN);
  let h = height * BUBBLE_HEIGHT[opts.size];
  let w = opts.shape === "circle" ? h * CIRCLE_SCALE : (h * 3) / 4;
  if (opts.shape === "circle") h = w;
  // Em vídeo muito estreito (tela de celular em pé), o avatar não passa de 40% da largura.
  const maxW = width * 0.4;
  if (w > maxW) {
    h = (h * maxW) / w;
    w = maxW;
  }
  w = Math.round(w);
  h = Math.round(h);
  const left = opts.corner.endsWith("left");
  const top = opts.corner.startsWith("top");
  return {
    x: left ? margin : width - margin - w,
    y: top ? margin : height - margin - h,
    w,
    h,
    r: opts.shape === "circle" ? w / 2 : Math.round(Math.min(w, h) * 0.08),
  };
}

/** Trechos do roteiro: um por parágrafo (separados por linha em branco). */
export function splitScript(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/** Teto da espera pelo fim de uma fala: cerca de 6 caracteres por segundo, com folga. */
export function speechTimeoutMs(text: string): number {
  return 10_000 + text.length * 170;
}

export interface RecordingFormat {
  mimeType: string;
  extension: "mp4" | "webm";
}

/** Formatos em ordem de preferência: MP4 (abre em qualquer lugar) e, sem ele, WebM. */
const FORMATS: RecordingFormat[] = [
  { mimeType: "video/mp4;codecs=avc1.640028,mp4a.40.2", extension: "mp4" },
  { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", extension: "mp4" },
  { mimeType: "video/mp4", extension: "mp4" },
  { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
  { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
  { mimeType: "video/webm", extension: "webm" },
];

export function pickFormat(isSupported: (mime: string) => boolean): RecordingFormat | null {
  return FORMATS.find((f) => isSupported(f.mimeType)) ?? null;
}

/** "apresentacao-lu-beleza-2026-11-29-1432.mp4" */
export function recordingFileName(name: string, at: Date, extension: string): string {
  const slug = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
  return `apresentacao-${slug || "avatar"}-${stamp}.${extension}`;
}

/** "1:05" */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
