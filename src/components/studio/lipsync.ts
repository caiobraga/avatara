"use client";

import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { WorkerClock } from "@/components/recorder/compositor";
import { alignEnvelopes } from "@/lib/studio";

/**
 * Sincronia medida pela boca: o MediaPipe (face landmarker, no navegador) lê a
 * abertura da mandíbula do avatar em cada quadro, e ela é comparada com o volume
 * da voz. O atraso com a maior correlação é o desencontro real entre a boca e a
 * voz, sem depender de quando cada gravação começou.
 */

const MEDIAPIPE_WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm";
const MODEL = "/studio/face_landmarker.task";
/** Taxa da série (quadros por segundo) usada na comparação. */
export const LIP_FPS = 30;
/**
 * O vídeo do avatar toca mais rápido durante a medida, e um relógio num Worker lê
 * o quadro atual a cada TICK_MS (20 leituras por segundo de vídeo). O relógio da
 * página (requestVideoFrameCallback) para com a aba escondida; o do Worker não.
 */
const SPEED = 2;
const TICK_MS = 25;
/** Abaixo disso a correlação não prova nada (pouca fala, rosto fora do quadro). */
const MIN_SCORE = 0.45;
const MIN_HALF_SCORE = 0.3;
/** Cada metade precisa de fala suficiente, e as duas precisam concordar (em quadros). */
const MIN_HALF_SECONDS = 8;
const AGREE_FRAMES = 5;

let shared: Promise<FaceLandmarker> | null = null;

function loadLandmarker(): Promise<FaceLandmarker> {
  shared ??= (async () => {
    const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
    const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);
    const make = (delegate: "GPU" | "CPU") =>
      FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: "VIDEO",
        outputFaceBlendshapes: true,
        numFaces: 1,
      });
    return make("GPU").catch(() => make("CPU"));
  })();
  shared.catch(() => {
    shared = null;
  });
  return shared;
}

/**
 * A abertura da mandíbula (0 a 1) nos primeiros maxSeconds do vídeo, em LIP_FPS
 * por segundo, no tempo do arquivo. null se não deu para ler o rosto.
 */
export async function jawTrack(blob: Blob, maxSeconds: number, onProgress: (f: number) => void): Promise<Float32Array | null> {
  const lm = await loadLandmarker();
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  const url = URL.createObjectURL(blob);
  v.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      v.onloadedmetadata = () => resolve();
      v.onerror = () => reject(new Error("vídeo do avatar não abriu"));
    });
    const c = document.createElement("canvas");
    const scale = Math.min(1, 384 / (v.videoWidth || 384));
    c.width = Math.round((v.videoWidth || 384) * scale);
    c.height = Math.round((v.videoHeight || 576) * scale);
    const ctx = c.getContext("2d")!;
    const samples: { t: number; jaw: number }[] = [];
    let lastTs = 0;
    let lastT = -1;
    const clock = new WorkerClock(TICK_MS);
    try {
      await new Promise<void>((resolve) => {
        const stopAt = Math.min(maxSeconds, Number.isFinite(v.duration) ? v.duration : maxSeconds);
        let off = () => {};
        const finish = () => {
          off();
          v.pause();
          resolve();
        };
        off = clock.onTick(() => {
          const t = v.currentTime;
          if (v.ended || t >= stopAt) return finish();
          if (t <= lastT + 0.005 || v.readyState < 2) return;
          lastT = t;
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const ts = Math.max(lastTs + 1, Math.round(t * 1000));
          lastTs = ts;
          const res = lm.detectForVideo(c, ts);
          const jaw = res.faceBlendshapes?.[0]?.categories.find((b) => b.categoryName === "jawOpen")?.score;
          if (jaw !== undefined) samples.push({ t, jaw });
          onProgress(Math.min(1, t / stopAt));
        });
        v.onended = finish;
        v.playbackRate = SPEED;
        void v.play().catch(finish);
      });
    } finally {
      clock.dispose();
    }
    if (samples.length < LIP_FPS * 3) return null;
    // Série regular em LIP_FPS, por interpolação linear entre os quadros lidos.
    const n = Math.floor((samples.at(-1)!.t + 0.001) * LIP_FPS);
    const out = new Float32Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const t = i / LIP_FPS;
      while (j < samples.length - 2 && samples[j + 1].t < t) j++;
      const a = samples[j];
      const b = samples[Math.min(j + 1, samples.length - 1)];
      out[i] = b.t > a.t ? a.jaw + ((b.jaw - a.jaw) * Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)))) : a.jaw;
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Volume do áudio em LIP_FPS por segundo. */
export function voiceTrack(buf: AudioBuffer): Float32Array {
  const d = buf.getChannelData(0);
  const spf = buf.sampleRate / LIP_FPS;
  const n = Math.floor(d.length / spf);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const a = Math.floor(f * spf);
    const b = Math.floor((f + 1) * spf);
    let s = 0;
    for (let i = a; i < b; i++) s += d[i] * d[i];
    out[f] = Math.sqrt(s / Math.max(1, b - a));
  }
  return out;
}

function smooth(x: Float32Array, r = 2): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let s = 0;
    let n = 0;
    for (let k = -r; k <= r; k++) {
      const v = x[i + k];
      if (v !== undefined) {
        s += v;
        n++;
      }
    }
    out[i] = s / n;
  }
  return out;
}

/**
 * Segundos entre a voz e a boca: a boca de um som que está no tempo t da voz
 * aparece no tempo t + resultado do vídeo do avatar. Só devolve a medida quando
 * ela é confiável: correlação forte no todo e o mesmo atraso nas duas metades
 * (uma boca que se mexe no silêncio ou some em algumas falas daria um atraso
 * falso). null nos outros casos.
 */
export function lipOffset(voice: Float32Array, jaw: Float32Array): number | null {
  const v = smooth(voice);
  const j = smooth(jaw);
  const min = -2 * LIP_FPS;
  const max = 3 * LIP_FPS;
  const full = alignEnvelopes(v.subarray(0, j.length + max), j, min, max);
  if (full.score < MIN_SCORE) return null;
  const half = Math.floor(j.length / 2);
  if (half < LIP_FPS * MIN_HALF_SECONDS) return null;
  const a = alignEnvelopes(v.subarray(0, half + max), j.subarray(0, half), min, max);
  const b = alignEnvelopes(v.subarray(half, j.length + max), j.subarray(half), min, max);
  if (Math.min(a.score, b.score) < MIN_HALF_SCORE || Math.abs(a.lag - b.lag) > AGREE_FRAMES) return null;
  return full.lag / LIP_FPS;
}
