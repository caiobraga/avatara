"use client";

import type { ImageSegmenter } from "@mediapipe/tasks-vision";
import { BACKGROUND_GRADIENTS, type AvatarBackground } from "@/lib/studio";

/**
 * Desenha o avatar num retângulo com o fundo escolhido. Para trocar o fundo, o
 * MediaPipe (selfie segmenter, no navegador) separa a pessoa do resto a cada
 * quadro; sem ele (carregando ou sem WebGL), o avatar sai com o fundo original.
 */

const MEDIAPIPE_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm";
const MODEL = "/studio/selfie_segmenter.tflite";
/** Largura da imagem que vai para o recorte: pequena basta (o contorno é suavizado depois). */
const MASK_INPUT_WIDTH = 192;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

export interface AvatarSource {
  source: CanvasImageSource | null;
  width: number;
  height: number;
}

let shared: Promise<ImageSegmenter> | null = null;

/** Um segmenter para a página toda (o modelo e o WebAssembly carregam uma vez). */
function loadSegmenter(): Promise<ImageSegmenter> {
  shared ??= (async () => {
    const { FilesetResolver, ImageSegmenter } = await import("@mediapipe/tasks-vision");
    const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
    const make = (delegate: "GPU" | "CPU") =>
      ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: "VIDEO",
        outputConfidenceMasks: true,
        outputCategoryMask: false,
      });
    return make("GPU").catch(() => make("CPU"));
  })();
  shared.catch(() => {
    shared = null;
  });
  return shared;
}

export class AvatarRenderer {
  private segmenter: ImageSegmenter | null = null;
  private loading = false;
  /** O recorte não carregou: avisa uma vez e segue com o fundo original. */
  failed = false;
  onFailed?: () => void;
  private small = document.createElement("canvas");
  private mask = document.createElement("canvas");
  private person = document.createElement("canvas");
  private maskData: ImageData | null = null;
  private bgImage: HTMLImageElement | null = null;
  private bgUrl = "";
  private ts = 0;

  /** Começa a carregar o recorte antes do primeiro quadro que precisar dele. */
  prepare() {
    if (this.segmenter || this.loading || this.failed) return;
    this.loading = true;
    loadSegmenter()
      .then((s) => {
        this.segmenter = s;
      })
      .catch((err) => {
        console.warn("recorte do fundo indisponível:", err);
        this.failed = true;
        this.onFailed?.();
      })
      .finally(() => {
        this.loading = false;
      });
  }

  get ready() {
    return Boolean(this.segmenter);
  }

  private image(url: string): HTMLImageElement | null {
    if (url !== this.bgUrl) {
      this.bgUrl = url;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = url;
      this.bgImage = img;
    }
    return this.bgImage?.complete && this.bgImage.naturalWidth ? this.bgImage : null;
  }

  /**
   * Desenha o avatar (corte object-cover puxado para cima, para a cabeça ficar
   * dentro) no retângulo r de ctx, já recortado pelos cantos de r.
   */
  draw(ctx: CanvasRenderingContext2D, a: AvatarSource, r: Rect, bg: AvatarBackground) {
    const w = Math.max(2, Math.round(r.w));
    const h = Math.max(2, Math.round(r.h));
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, r.r);
    ctx.clip();
    if (!a.source || !a.width || !a.height) {
      ctx.restore();
      return;
    }
    const s = Math.max(w / a.width, h / a.height);
    const cw = w / s;
    const ch = h / s;
    const sx = (a.width - cw) / 2;
    const sy = (a.height - ch) * 0.15;

    if (bg.kind !== "original") this.prepare();
    if (bg.kind === "original" || !this.segmenter) {
      ctx.drawImage(a.source, sx, sy, cw, ch, r.x, r.y, r.w, r.h);
      ctx.restore();
      return;
    }

    // 1. A pessoa, no tamanho do retângulo.
    if (this.person.width !== w || this.person.height !== h) {
      this.person.width = w;
      this.person.height = h;
    }
    const pctx = this.person.getContext("2d")!;
    pctx.globalCompositeOperation = "source-over";
    pctx.clearRect(0, 0, w, h);
    pctx.drawImage(a.source, sx, sy, cw, ch, 0, 0, w, h);

    // 2. A máscara, calculada numa cópia pequena.
    const mw = MASK_INPUT_WIDTH;
    const mh = Math.max(2, Math.round((MASK_INPUT_WIDTH * h) / w));
    if (this.small.width !== mw || this.small.height !== mh) {
      this.small.width = mw;
      this.small.height = mh;
    }
    this.small.getContext("2d")!.drawImage(this.person, 0, 0, mw, mh);
    let ok = false;
    try {
      this.ts += 33;
      const result = this.segmenter.segmentForVideo(this.small, this.ts);
      const masks = result.confidenceMasks ?? [];
      const m = masks.at(-1);
      if (m) {
        const conf = m.getAsFloat32Array();
        if (this.mask.width !== m.width || this.mask.height !== m.height || !this.maskData) {
          this.mask.width = m.width;
          this.mask.height = m.height;
          this.maskData = new ImageData(m.width, m.height);
        }
        const px = this.maskData.data;
        for (let i = 0; i < conf.length; i++) {
          // Borda suave: abaixo de 0,25 some, acima de 0,75 fica inteiro.
          const v = Math.min(1, Math.max(0, (conf[i] - 0.25) / 0.5));
          px[i * 4 + 3] = v * 255;
        }
        this.mask.getContext("2d")!.putImageData(this.maskData, 0, 0);
        ok = true;
      }
      result.close();
    } catch (err) {
      console.warn("recorte falhou neste quadro:", err);
    }
    if (!ok) {
      ctx.drawImage(a.source, sx, sy, cw, ch, r.x, r.y, r.w, r.h);
      ctx.restore();
      return;
    }
    pctx.globalCompositeOperation = "destination-in";
    pctx.imageSmoothingEnabled = true;
    pctx.drawImage(this.mask, 0, 0, w, h);
    pctx.globalCompositeOperation = "source-over";

    // 3. O fundo, depois a pessoa por cima.
    this.drawBackground(ctx, a, { sx, sy, cw, ch }, r, bg);
    ctx.drawImage(this.person, r.x, r.y, r.w, r.h);
    ctx.restore();
  }

  private drawBackground(
    ctx: CanvasRenderingContext2D,
    a: AvatarSource,
    crop: { sx: number; sy: number; cw: number; ch: number },
    r: Rect,
    bg: AvatarBackground,
  ) {
    if (bg.kind === "color") {
      ctx.fillStyle = bg.color;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    } else if (bg.kind === "blur" && a.source) {
      ctx.save();
      ctx.filter = `blur(${Math.max(6, Math.round(r.w * 0.04))}px)`;
      // Um pouco maior que o quadro: o desfoque não deixa a borda clara.
      const pad = r.w * 0.06;
      ctx.drawImage(a.source, crop.sx, crop.sy, crop.cw, crop.ch, r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2);
      ctx.restore();
    } else if (bg.kind === "gradient") {
      const stops = (BACKGROUND_GRADIENTS.find((g) => g.id === bg.id) ?? BACKGROUND_GRADIENTS[0]).stops;
      const grad = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
      grad.addColorStop(0, stops[0]);
      grad.addColorStop(1, stops[1]);
      ctx.fillStyle = grad;
      ctx.fillRect(r.x, r.y, r.w, r.h);
    } else if (bg.kind === "image") {
      const img = this.image(bg.url);
      if (!img) {
        ctx.fillStyle = "#e7e5e4";
        ctx.fillRect(r.x, r.y, r.w, r.h);
        return;
      }
      const s = Math.max(r.w / img.naturalWidth, r.h / img.naturalHeight);
      const w = r.w / s;
      const h = r.h / s;
      ctx.drawImage(img, (img.naturalWidth - w) / 2, (img.naturalHeight - h) / 2, w, h, r.x, r.y, r.w, r.h);
    }
  }
}

/** Selo "Avatar de IA": todo uso do avatar sai identificado como IA. */
export function drawAiLabel(ctx: CanvasRenderingContext2D, r: Rect, frameHeight: number, label = "✦ Avatar de IA") {
  const fs = Math.max(11, Math.round(frameHeight * 0.019));
  ctx.save();
  ctx.font = `600 ${fs}px system-ui, sans-serif`;
  const tw = ctx.measureText(label).width;
  const pw = tw + fs * 1.2;
  const ph = fs * 1.7;
  const px = r.x + (r.w - pw) / 2;
  const py = r.y + r.h - ph - fs * 0.6;
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, ph / 2);
  ctx.fillStyle = "rgba(0,0,0,0.6)";
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, px + pw / 2, py + ph / 2 + 1);
  ctx.restore();
}
