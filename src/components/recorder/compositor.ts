"use client";

import { bubbleRect, outputSize, type BubbleOptions, type RecordingFormat } from "@/lib/presentation";

/**
 * Junta num só vídeo a tela compartilhada e o avatar por cima, e grava.
 *
 * - O quadro é desenhado num canvas a cada batida de um relógio num Worker: o
 *   relógio da página para (requestAnimationFrame) ou fica lento (setTimeout)
 *   quando a aba sai de vista, e quem grava a tela está justamente em outra janela.
 * - O áudio (voz do avatar, som da tela e microfone) passa por um AudioContext.
 * - O MediaRecorder grava o canvas com o áudio misturado.
 */

export interface AvatarFrame {
  /** O que desenhar agora: o vídeo ao vivo, o retrato, ou nada (desenha as iniciais). */
  source: CanvasImageSource | null;
  width: number;
  height: number;
}

export interface CompositorOptions {
  screen: MediaStream;
  format: RecordingFormat;
  bubble: BubbleOptions;
  /** Lido a cada quadro: o palco do avatar muda (vídeo ao vivo, retrato) durante a gravação. */
  avatar: () => AvatarFrame;
  /** A legenda da fala em curso, desenhada no rodapé (vazio: sem legenda). */
  subtitle: () => string;
  /** Iniciais e cores de fundo, se o avatar ainda não tiver imagem. */
  initials: string;
  backdrop: [string, string];
  label: string;
  fps?: number;
}

const WORKER_CLOCK = `let t=null;onmessage=e=>{clearInterval(t);t=null;if(e.data>0)t=setInterval(()=>postMessage(0),e.data)}`;

/** Um relógio que não para com a aba escondida. */
export class WorkerClock {
  private worker: Worker;
  private url: string;
  private listeners = new Set<() => void>();

  constructor(intervalMs: number) {
    this.url = URL.createObjectURL(new Blob([WORKER_CLOCK], { type: "text/javascript" }));
    this.worker = new Worker(this.url);
    this.worker.onmessage = () => {
      for (const fn of [...this.listeners]) fn();
    };
    this.worker.postMessage(intervalMs);
  }

  onTick(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Espera ms pelo relógio do Worker (o setTimeout da página atrasa com a aba escondida). */
  sleep(ms: number, cancelled?: () => boolean): Promise<void> {
    const until = performance.now() + ms;
    return new Promise((resolve) => {
      const off = this.onTick(() => {
        if (performance.now() >= until || cancelled?.()) {
          off();
          resolve();
        }
      });
    });
  }

  dispose() {
    this.worker.postMessage(0);
    this.worker.terminate();
    URL.revokeObjectURL(this.url);
    this.listeners.clear();
  }
}

export class PresentationCompositor {
  readonly canvas: HTMLCanvasElement;
  readonly clock: WorkerClock;
  private ctx: CanvasRenderingContext2D;
  private screenVideo: HTMLVideoElement;
  private audio: AudioContext;
  private mix: MediaStreamAudioDestinationNode;
  private connected = new Set<string>();
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private offTick: () => void;
  private canvasTrack: CanvasCaptureMediaStreamTrack;
  bubble: BubbleOptions;
  /** Quadro de espera (contagem regressiva) por cima de tudo; null: nenhum. */
  overlay: string | null = null;

  constructor(private opts: CompositorOptions) {
    const fps = opts.fps ?? 30;
    this.bubble = opts.bubble;
    const settings = opts.screen.getVideoTracks()[0]?.getSettings() ?? {};
    const size = outputSize(settings.width ?? 1280, settings.height ?? 720);
    this.canvas = document.createElement("canvas");
    this.canvas.width = size.width;
    this.canvas.height = size.height;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Este navegador não desenha em canvas.");
    this.ctx = ctx;

    this.screenVideo = document.createElement("video");
    this.screenVideo.muted = true;
    this.screenVideo.playsInline = true;
    this.screenVideo.srcObject = opts.screen;
    void this.screenVideo.play().catch(() => undefined);

    // Criado dentro do clique (quem chama está nele): o navegador libera o áudio.
    this.audio = new AudioContext();
    this.mix = this.audio.createMediaStreamDestination();
    // Silêncio contínuo: sem entrada, o Chrome não gera áudio na trilha, e o MP4 espera o áudio
    // para começar (a gravação sairia só com os últimos segundos). A voz do avatar entra depois.
    const silence = this.audio.createConstantSource();
    silence.offset.value = 0;
    silence.connect(this.mix);
    silence.start();
    if (opts.screen.getAudioTracks().length) this.addAudio(opts.screen);

    const stream = this.canvas.captureStream(0);
    this.canvasTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    this.clock = new WorkerClock(Math.round(1000 / fps));
    this.offTick = this.clock.onTick(() => this.draw());
  }

  /** Mistura mais uma fonte de áudio na gravação (a mesma fonte só entra uma vez). */
  addAudio(stream: MediaStream) {
    const tracks = stream.getAudioTracks();
    if (!tracks.length || tracks.every((t) => this.connected.has(t.id))) return;
    tracks.forEach((t) => this.connected.add(t.id));
    this.audio.createMediaStreamSource(new MediaStream(tracks)).connect(this.mix);
  }

  start() {
    if (this.recorder) return;
    void this.audio.resume();
    // O primeiro quadro do arquivo é o último desenhado: redesenha já sem a contagem regressiva.
    this.overlay = null;
    this.draw();
    const tracks = [this.canvasTrack, ...this.mix.stream.getAudioTracks()];
    const recorder = new MediaRecorder(new MediaStream(tracks), {
      mimeType: this.opts.format.mimeType,
      videoBitsPerSecond: 6_000_000,
      audioBitsPerSecond: 128_000,
    });
    recorder.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    recorder.start(1000);
    this.recorder = recorder;
  }

  get recording() {
    return this.recorder?.state === "recording";
  }

  /** Para a gravação e devolve o arquivo. */
  stop(): Promise<Blob | null> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === "inactive") return Promise.resolve(null);
    return new Promise((resolve) => {
      recorder.onstop = () => resolve(new Blob(this.chunks, { type: this.opts.format.mimeType.split(";")[0] }));
      recorder.stop();
    });
  }

  dispose() {
    this.offTick();
    this.clock.dispose();
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
    this.canvasTrack.stop();
    this.screenVideo.srcObject = null;
    void this.audio.close().catch(() => undefined);
  }

  private draw() {
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    ctx.fillStyle = "#0b0b0f";
    ctx.fillRect(0, 0, W, H);

    // Tela: inteira dentro do quadro (a janela compartilhada pode mudar de tamanho).
    const v = this.screenVideo;
    if (v.videoWidth && v.videoHeight) {
      const s = Math.min(W / v.videoWidth, H / v.videoHeight);
      const w = v.videoWidth * s;
      const h = v.videoHeight * s;
      ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
    }

    const r = bubbleRect(W, H, this.bubble);
    this.drawAvatar(r);
    this.drawSubtitle(r);
    if (this.overlay) this.drawOverlay(this.overlay);
    this.canvasTrack.requestFrame();
  }

  private drawAvatar(r: ReturnType<typeof bubbleRect>) {
    const { ctx } = this;
    const H = this.canvas.height;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = H * 0.02;
    ctx.shadowOffsetY = H * 0.006;
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, r.r);
    const grad = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
    grad.addColorStop(0, this.opts.backdrop[0]);
    grad.addColorStop(1, this.opts.backdrop[1]);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, r.r);
    ctx.clip();
    const a = this.opts.avatar();
    if (a.source && a.width && a.height) {
      // Preenche o quadro (object-cover), com o corte puxado para cima: a cabeça fica dentro.
      const s = Math.max(r.w / a.width, r.h / a.height);
      const cw = r.w / s;
      const ch = r.h / s;
      ctx.drawImage(a.source, (a.width - cw) / 2, (a.height - ch) * 0.15, cw, ch, r.x, r.y, r.w, r.h);
    } else {
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.font = `700 ${Math.round(r.w * 0.3)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(this.opts.initials, r.x + r.w / 2, r.y + r.h / 2);
    }
    ctx.restore();

    // Selo "Avatar de IA": todo uso do avatar sai identificado como IA.
    const fs = Math.max(11, Math.round(H * 0.019));
    ctx.save();
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    const tw = ctx.measureText(this.opts.label).width;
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
    ctx.fillText(this.opts.label, px + pw / 2, py + ph / 2 + 1);
    ctx.restore();
  }

  private drawSubtitle(bubble: ReturnType<typeof bubbleRect>) {
    const text = this.opts.subtitle().trim();
    if (!text) return;
    const { ctx } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const fs = Math.max(14, Math.round(H * 0.034));
    ctx.save();
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    // A legenda fica na faixa de baixo, fora da coluna do avatar quando ele está embaixo.
    const below = bubble.y + bubble.h > H * 0.6;
    const side = below ? bubble.w + 2 * (W - bubble.x - bubble.w) : W * 0.15;
    const maxW = Math.max(W * 0.35, W - 2 * side);
    const lines = wrap(ctx, text, maxW).slice(-2);
    const lh = fs * 1.35;
    const pad = fs * 0.5;
    const boxW = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
    const boxH = lines.length * lh + pad;
    const x = (W - boxW) / 2;
    const y = H - H * 0.05 - boxH;
    ctx.beginPath();
    ctx.roundRect(x, y, boxW, boxH, fs * 0.4);
    ctx.fillStyle = "rgba(0,0,0,0.65)";
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    lines.forEach((l, i) => ctx.fillText(l, W / 2, y + pad / 2 + i * lh + fs * 0.12));
    ctx.restore();
  }

  private drawOverlay(text: string) {
    const { ctx } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.save();
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#fff";
    ctx.font = `800 ${Math.round(H * 0.22)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, W / 2, H / 2);
    ctx.restore();
  }
}

/** Quebra o texto em linhas que cabem em maxWidth. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}
