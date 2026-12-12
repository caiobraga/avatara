/**
 * O quadro do vídeo de produto, igual na gravação ao vivo (OrderRecorder) e no
 * selo do vídeo renderizado pela Anam (RenderFinisher): recorte 9:16 em
 * 720×1280 com o selo "Avatar de IA · #publi" no próprio arquivo. Só no navegador.
 */

export const OUT_W = 720;
export const OUT_H = 1280;
/**
 * Menos quadros que isso por segundo: o navegador está segurando o desenho (aba
 * coberta ou em segundo plano) e o vídeo sairia travado. A gravação para.
 */
export const MIN_FPS = 8;
/** Ordem de preferência: MP4 primeiro (TikTok Shop e Shopee preferem), WebM se o navegador só grava WebM. */
const MIME_TYPES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

export function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Recorte 9:16 no centro do quadro da Anam (768×1152), com o selo. */
export function drawFrame(ctx: CanvasRenderingContext2D, video: HTMLVideoElement) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const target = OUT_W / OUT_H;
  let sx = 0;
  let sy = 0;
  let sw = vw;
  let sh = vh;
  if (vw / vh > target) {
    sw = vh * target;
    sx = (vw - sw) / 2;
  } else {
    sh = vw / target;
    sy = (vh - sh) / 2;
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, OUT_W, OUT_H);
  // Selo fixo no vídeo (CDC art. 36 e guia do CONAR): a legenda do post pode ser apagada, o vídeo não.
  const label = "Avatar de IA · #publi"; // o mesmo selo da sala ao vivo
  ctx.font = "600 30px system-ui, -apple-system, sans-serif";
  const w = ctx.measureText(label).width + 36;
  ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
  ctx.beginPath();
  ctx.roundRect(28, 36, w, 52, 26);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 46, 63);
}
