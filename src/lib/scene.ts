import type { RecordingLayout } from "@/db/schema";

/**
 * A cena do Estúdio (components/creator/StudioRecorder.tsx): o que entra no
 * vídeo e onde fica a câmera. Só contas, sem DOM, para dar para testar
 * (tests/scene.test.ts) e para a prévia e a gravação usarem a mesma caixa.
 */

/** "camera": só a câmera, em pé (9:16). "screen_camera": a tela com a câmera no canto. "screen": só a tela. */
export const SCENES = ["camera", "screen_camera", "screen"] as const;
export type Scene = (typeof SCENES)[number];

export const CORNERS = ["br", "bl", "tr", "tl"] as const;
export type Corner = (typeof CORNERS)[number];

/** Pequena, média ou grande: a fração da largura do vídeo que a câmera ocupa. */
export const BUBBLE_SIZES = { s: 0.22, m: 0.3, l: 0.38 } as const;
export type BubbleSize = keyof typeof BUBBLE_SIZES;

export type BubbleShape = "rounded" | "circle";

export interface Bubble {
  corner: Corner;
  size: BubbleSize;
  shape: BubbleShape;
}

/** Média e arredondada, embaixo à direita: longe do título e dos menus da maioria das telas. */
export const DEFAULT_BUBBLE: Bubble = { corner: "br", size: "m", shape: "rounded" };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** O vídeo só da câmera, em pé. */
export const CAMERA_FRAME = { width: 720, height: 1280 } as const;

/** O lado maior do vídeo da tela: 1280 px mantém o arquivo leve (5 min ≈ 75 MB). */
export const SCREEN_MAX_SIDE = 1280;

/** O teto de uma gravação, o mesmo de lib/recordings.ts. */
export const STUDIO_MAX_SECONDS = 300;

/** Os segundos de contagem antes de gravar. */
export const COUNTDOWN_SECONDS = 3;

/** O tamanho do quadro da gravação da tela: a proporção da tela, com o lado maior até `maxSide`, em pixels pares. */
export function screenFrame(width: number, height: number, maxSide = SCREEN_MAX_SIDE): { width: number; height: number } {
  if (!(width > 0 && height > 0)) return { width: 1280, height: 720 };
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(width * scale), height: even(height * scale) };
}

/**
 * A caixa da câmera dentro do quadro, em pixels. A largura é a fração do
 * tamanho escolhido; a altura segue a câmera (ou é igual à largura, no
 * círculo). A margem é 2% da largura do quadro. A caixa nunca passa do quadro.
 */
export function bubbleBox(frameW: number, frameH: number, camW: number, camH: number, bubble: Bubble): Box {
  const margin = Math.round(frameW * 0.02);
  let w = Math.round(frameW * BUBBLE_SIZES[bubble.size]);
  let h = bubble.shape === "circle" ? w : Math.round((w * (camH > 0 ? camH : 3)) / (camW > 0 ? camW : 4));
  // Uma câmera em pé numa tela larga e baixa: a altura manda.
  const maxH = frameH - 2 * margin;
  if (h > maxH) {
    w = Math.round((w * maxH) / h);
    h = maxH;
  }
  const right = bubble.corner === "br" || bubble.corner === "tr";
  const bottom = bubble.corner === "br" || bubble.corner === "bl";
  return {
    x: right ? frameW - w - margin : margin,
    y: bottom ? frameH - h - margin : margin,
    w,
    h,
  };
}

/**
 * O recorte da fonte que cobre o destino sem distorcer (como object-fit: cover),
 * centralizado. Devolve a parte da fonte a desenhar.
 */
export function coverCrop(srcW: number, srcH: number, dstW: number, dstH: number): Box {
  if (!(srcW > 0 && srcH > 0 && dstW > 0 && dstH > 0)) return { x: 0, y: 0, w: Math.max(0, srcW), h: Math.max(0, srcH) };
  const scale = Math.max(dstW / srcW, dstH / srcH);
  const w = dstW / scale;
  const h = dstH / scale;
  return { x: (srcW - w) / 2, y: (srcH - h) / 2, w, h };
}

/**
 * O layout salvo com a gravação (lib/recordings.ts). Na tela com a câmera, a
 * caixa vai em frações do quadro: "Com o meu avatar" põe o avatar no lugar da
 * câmera. Sem câmera, não há onde pôr o avatar: vai como "upload".
 */
export function sceneLayout(scene: Scene, box: Box | null, frameW: number, frameH: number): RecordingLayout {
  if (scene === "camera") return { kind: "camera" };
  if (scene === "screen_camera" && box && frameW > 0 && frameH > 0) {
    const r = (n: number) => Math.round(n * 10_000) / 10_000;
    return { kind: "screen", box: { x: r(box.x / frameW), y: r(box.y / frameH), w: r(box.w / frameW), h: r(box.h / frameH) } };
  }
  return { kind: "upload" };
}

/** "1:05". */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Nível do microfone (0 a 1) a partir das amostras de um AnalyserNode, com folga para a voz normal encher a barra. */
export function micLevel(samples: ArrayLike<number>): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(1, rms * 4);
}
