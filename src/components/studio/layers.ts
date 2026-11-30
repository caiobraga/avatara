"use client";

/**
 * Grava cada camada num arquivo separado (a tela, o avatar, a voz e o som da
 * tela), para a edição poder cortar e refazer o layout depois. O avatar vai num
 * arquivo só com o vídeo e o áudio que voltam da Anam: assim a boca e a voz
 * nunca se desencontram dentro dele. Cada arquivo guarda quando começou, em
 * relação à tela.
 */

export type LayerName = "screen" | "avatar" | "voice" | "screenAudio";

export interface Layer {
  blob: Blob;
  /** Segundos entre o começo da tela e o começo deste arquivo. */
  offset: number;
}

export type Take = Partial<Record<LayerName, Layer>> & {
  /** Duração da gravação, em segundos (pelo relógio da página). */
  duration: number;
  screenSize: { width: number; height: number };
  /** A conexão do avatar caiu durante a gravação: segundos desde o começo da tela. */
  avatarLostAt?: number;
  /** A voz já passou pela redução de ruído com IA ao vivo. */
  voiceDenoised?: boolean;
};

const VIDEO_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
const AUDIO_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
const AV_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];

/**
 * WebM primeiro: a edição pula de um ponto a outro do vídeo, e o WebM do
 * MediaRecorder aceita isso depois do truque da duração (ver prepareVideo).
 */
export function pickLayerType(kind: "video" | "audio" | "av"): string | null {
  const list = kind === "video" ? VIDEO_TYPES : kind === "audio" ? AUDIO_TYPES : AV_TYPES;
  return list.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

interface Running {
  recorder: MediaRecorder;
  chunks: Blob[];
  startedAt: number;
  type: string;
}

export class LayerRecorder {
  private running = new Map<LayerName, Running>();
  private t0 = 0;
  private stoppedAt = 0;
  private avatarLostAt = 0;

  /** A conexão do avatar caiu agora: a edição troca o avatar pela foto e a voz dele pelo microfone daqui em diante. */
  markAvatarLost() {
    if (!this.avatarLostAt) this.avatarLostAt = performance.now();
  }

  /** Começa a gravar uma camada (pode ser chamada depois do start, para a camada que chega atrasada). */
  add(name: LayerName, tracks: MediaStreamTrack[], kind: "video" | "audio" | "av") {
    if (this.running.has(name) || !tracks.length) return;
    // Sem faixa de áudio, "av" grava só o vídeo.
    const type = pickLayerType(kind === "av" && !tracks.some((t) => t.kind === "audio") ? "video" : kind);
    if (!type) return;
    const recorder = new MediaRecorder(new MediaStream(tracks), {
      mimeType: type,
      // Um quadro-chave por segundo (o padrão do Chrome é um a cada 100 quadros): a edição pula de um
      // ponto a outro, e cada pulo decodifica desde o último quadro-chave. Navegadores sem a opção a ignoram.
      ...(kind !== "audio" ? { videoBitsPerSecond: name === "screen" ? 5_000_000 : 2_500_000, videoKeyFrameIntervalDuration: 1000 } : {}),
      ...(kind !== "video" ? { audioBitsPerSecond: 160_000 } : {}),
    });
    const run: Running = { recorder, chunks: [], startedAt: performance.now(), type: type.split(";")[0] };
    recorder.onstart = () => {
      run.startedAt = performance.now();
    };
    recorder.ondataavailable = (e) => {
      if (e.data.size) run.chunks.push(e.data);
    };
    recorder.start(1000);
    this.running.set(name, run);
    if (name === "screen") this.t0 = run.startedAt;
  }

  has(name: LayerName) {
    return this.running.has(name);
  }

  async stop(screenSize: Take["screenSize"]): Promise<Take> {
    this.stoppedAt = performance.now();
    const t0 = this.running.get("screen")?.startedAt ?? this.t0;
    const entries = await Promise.all(
      [...this.running.entries()].map(
        ([name, run]) =>
          new Promise<[LayerName, Layer] | null>((resolve) => {
            const done = () => {
              const blob = new Blob(run.chunks, { type: run.type });
              resolve(blob.size ? [name, { blob, offset: (run.startedAt - t0) / 1000 }] : null);
            };
            if (run.recorder.state === "inactive") return done();
            run.recorder.onstop = done;
            run.recorder.stop();
          }),
      ),
    );
    this.running.clear();
    const take: Take = { duration: Math.max(0, (this.stoppedAt - t0) / 1000), screenSize };
    for (const e of entries) if (e) take[e[0]] = e[1];
    if (this.avatarLostAt && take.avatar) take.avatarLostAt = Math.max(0, (this.avatarLostAt - t0) / 1000);
    return take;
  }

  cancel() {
    for (const run of this.running.values()) if (run.recorder.state !== "inactive") run.recorder.stop();
    this.running.clear();
  }
}

/**
 * Deixa um vídeo do MediaRecorder pronto para pular de um ponto a outro: o WebM
 * dele não traz a duração, e o Chrome só a calcula depois de um pulo para o fim.
 */
export async function prepareVideo(blob: Blob): Promise<HTMLVideoElement> {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.src = URL.createObjectURL(blob);
  await new Promise<void>((resolve, reject) => {
    v.onloadedmetadata = () => resolve();
    v.onerror = () => reject(new Error("Não deu para abrir um pedaço da gravação."));
  });
  if (!Number.isFinite(v.duration)) {
    await new Promise<void>((resolve) => {
      const done = () => {
        v.removeEventListener("durationchange", check);
        resolve();
      };
      const check = () => Number.isFinite(v.duration) && done();
      v.addEventListener("durationchange", check);
      v.currentTime = 1e101;
      setTimeout(done, 4000);
    });
  }
  await seekTo(v, 0);
  return v;
}

/** Pula o vídeo para t (segundos) e espera o quadro ficar pronto. */
export function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  const target = Math.max(0, Number.isFinite(v.duration) ? Math.min(t, Math.max(0, v.duration - 0.05)) : t);
  if (Math.abs(v.currentTime - target) < 0.01 && v.readyState >= 2) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      v.removeEventListener("seeked", done);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, 3000);
    v.addEventListener("seeked", done);
    v.currentTime = target;
  });
}

/** Lê um arquivo de áudio gravado como AudioBuffer (para tocar no ponto exato e cortar). */
export async function decodeLayer(ctx: BaseAudioContext, blob: Blob): Promise<AudioBuffer | null> {
  try {
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  } catch (err) {
    console.warn("não deu para ler um áudio da gravação:", err);
    return null;
  }
}
