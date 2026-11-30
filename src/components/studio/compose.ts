"use client";

import { bubbleRect } from "@/lib/presentation";
import type { StudioLayout } from "@/lib/studio";
import { drawAiLabel, type AvatarRenderer, type AvatarSource } from "./avatar-renderer";

/**
 * Um quadro do vídeo: a tela inteira dentro do quadro e o avatar no canto, com o
 * fundo escolhido e o selo de IA. O mesmo desenho serve para a prévia ao vivo, a
 * edição e a exportação.
 */
export function composeFrame(
  ctx: CanvasRenderingContext2D,
  screen: { source: CanvasImageSource | null; width: number; height: number },
  avatar: AvatarSource,
  layout: StudioLayout,
  renderer: AvatarRenderer,
) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  ctx.fillStyle = "#0b0b0f";
  ctx.fillRect(0, 0, W, H);
  if (screen.source && screen.width && screen.height) {
    const s = Math.min(W / screen.width, H / screen.height);
    const w = screen.width * s;
    const h = screen.height * s;
    ctx.drawImage(screen.source, (W - w) / 2, (H - h) / 2, w, h);
  }
  if (!layout.showAvatar) return;
  const r = bubbleRect(W, H, layout);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = H * 0.02;
  ctx.shadowOffsetY = H * 0.006;
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, r.r);
  ctx.fillStyle = "#d6d3d1";
  ctx.fill();
  ctx.restore();
  renderer.draw(ctx, avatar, r, layout.background);
  drawAiLabel(ctx, r, H);
}

/** O quadro que um <video> ou <img> oferece agora (nada, se ainda não carregou). */
export function frameOf(el: HTMLVideoElement | HTMLImageElement | null): AvatarSource {
  if (el instanceof HTMLVideoElement && el.videoWidth) return { source: el, width: el.videoWidth, height: el.videoHeight };
  if (el instanceof HTMLImageElement && el.naturalWidth) return { source: el, width: el.naturalWidth, height: el.naturalHeight };
  return { source: null, width: 0, height: 0 };
}

/** URL de uma imagem que o canvas pode ler: as do R2 passam pelo próprio site (o R2 não manda CORS). */
export function canvasImageUrl(url: string): string {
  return url.startsWith("/") || url.startsWith("blob:") ? url : `/api/media/image?url=${encodeURIComponent(url)}`;
}
