"use client";

import type { AudioEnhance } from "@/lib/studio";

/**
 * Tratamento da voz, igual ao vivo e na edição (Web Audio):
 * filtro de graves (80 Hz) → redução de ruído com IA → compressor → presença
 * (+2 dB em 3 kHz) → limitador. A IA é o GTCRN (rede neural leve de limpeza de
 * voz) e, sem ele, o RNNoise; os dois rodam num AudioWorklet, em 48 kHz, pela
 * @sapphi-red/web-noise-suppressor (arquivos em public/studio/ruido).
 */

export const FX_SAMPLE_RATE = 48_000;
const BASE = "/studio/ruido";
/** Silêncio antes do áudio na renderização fora do tempo real, e o tempo de espera do modelo nele. */
const PREROLL_S = 0.5;
const WARMUP_MS = 1200;
/** Atraso que a rede de redução de ruído põe no áudio (medido em 48 kHz). */
const DENOISE_LATENCY_S = 0.032;

type Denoiser = "gtcrn" | "rnnoise";
const wasm = new Map<Denoiser, Promise<ArrayBuffer>>();
const loaded = new WeakMap<BaseAudioContext, Set<Denoiser>>();

async function loadWasm(kind: Denoiser): Promise<ArrayBuffer> {
  let p = wasm.get(kind);
  if (!p) {
    const lib = await import("@sapphi-red/web-noise-suppressor");
    p =
      kind === "gtcrn"
        ? lib.loadGtcrn({ url: `${BASE}/gtcrn.wasm` })
        : lib.loadRnnoise({ url: `${BASE}/rnnoise.wasm`, simdUrl: `${BASE}/rnnoise_simd.wasm` });
    p.catch(() => wasm.delete(kind));
    wasm.set(kind, p);
  }
  return p;
}

async function makeDenoiser(ctx: BaseAudioContext, kind: Denoiser): Promise<AudioWorkletNode> {
  if (ctx.sampleRate !== FX_SAMPLE_RATE) throw new Error(`A redução de ruído pede 48 kHz (o áudio está em ${ctx.sampleRate} Hz).`);
  const lib = await import("@sapphi-red/web-noise-suppressor");
  const binary = await loadWasm(kind);
  const done = loaded.get(ctx) ?? new Set<Denoiser>();
  if (!done.has(kind)) {
    await ctx.audioWorklet.addModule(`${BASE}/${kind}-worklet.js`);
    done.add(kind);
    loaded.set(ctx, done);
  }
  // As classes pedem AudioContext; um OfflineAudioContext serve igual.
  const c = ctx as AudioContext;
  return kind === "gtcrn"
    ? new lib.GtcrnWorkletNode(c, { maxChannels: 1, wasmBinary: binary })
    : new lib.RnnoiseWorkletNode(c, { maxChannels: 1, wasmBinary: binary });
}

/** O melhor redutor de ruído que carregar: GTCRN, senão RNNoise, senão nenhum. */
export async function denoiser(ctx: BaseAudioContext): Promise<AudioWorkletNode | null> {
  for (const kind of ["gtcrn", "rnnoise"] as const) {
    try {
      return await makeDenoiser(ctx, kind);
    } catch (err) {
      console.warn(`redução de ruído ${kind} indisponível:`, err);
    }
  }
  return null;
}

export interface Chain {
  input: AudioNode;
  output: AudioNode;
  /** A IA de ruído entrou mesmo (false: o navegador não carregou o modelo). */
  denoised: boolean;
}

/** Monta a cadeia de tratamento num contexto (ao vivo ou offline). */
export async function buildChain(ctx: BaseAudioContext, opts: AudioEnhance): Promise<Chain> {
  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 80;
  highpass.Q.value = 0.7;
  let last: AudioNode = highpass;
  let denoised = false;
  if (opts.denoise) {
    const d = await denoiser(ctx);
    if (d) {
      last.connect(d);
      last = d;
      denoised = true;
    }
  }
  if (opts.polish) {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24;
    comp.knee.value = 8;
    comp.ratio.value = 3;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 3000;
    presence.Q.value = 0.9;
    presence.gain.value = 2;
    const makeup = ctx.createGain();
    makeup.gain.value = 1.6;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1.5;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.08;
    last.connect(comp);
    comp.connect(presence).connect(makeup).connect(limiter);
    last = limiter;
  }
  return { input: highpass, output: last, denoised };
}

/** Deixa a fala num volume padrão: a média da parte falada em -18 dBFS, sem passar de -1 dBFS no pico. */
function normalize(buf: AudioBuffer) {
  const d = buf.getChannelData(0);
  const win = Math.round(buf.sampleRate * 0.05);
  let sum = 0;
  let n = 0;
  let peak = 0;
  for (let i = 0; i + win <= d.length; i += win) {
    let s = 0;
    for (let j = i; j < i + win; j++) {
      s += d[j] * d[j];
      peak = Math.max(peak, Math.abs(d[j]));
    }
    const rms = Math.sqrt(s / win);
    // Só as janelas com fala contam para a média.
    if (rms > 0.01) {
      sum += rms * rms;
      n++;
    }
  }
  if (!n || !peak) return;
  const rms = Math.sqrt(sum / n);
  const gain = Math.min(10 ** (-18 / 20) / rms, 10 ** (-1 / 20) / peak, 8);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const ch = buf.getChannelData(c);
    for (let i = 0; i < ch.length; i++) ch[i] *= gain;
  }
}

/**
 * Trata um áudio inteiro, fora do tempo real (OfflineAudioContext em 48 kHz).
 * Devolve um áudio novo, com a mesma duração e no mesmo lugar no tempo.
 */
export async function enhanceBuffer(buf: AudioBuffer, opts: AudioEnhance): Promise<{ buffer: AudioBuffer; denoised: boolean }> {
  // Um trecho de silêncio antes do áudio: o modelo da IA carrega dentro do worklet sem avisar, e
  // a renderização fora do tempo real passaria por cima dele. Pausamos nesse trecho até carregar.
  const pre = PREROLL_S;
  const length = Math.ceil((buf.duration + pre + 0.2) * FX_SAMPLE_RATE);
  const ctx = new OfflineAudioContext(1, length, FX_SAMPLE_RATE);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const chain = await buildChain(ctx, opts);
  src.connect(chain.input);
  chain.output.connect(ctx.destination);
  src.start(pre);
  if (chain.denoised) {
    const pause = ctx.suspend(128 / FX_SAMPLE_RATE).then(async () => {
      await new Promise((r) => setTimeout(r, WARMUP_MS));
      await ctx.resume();
    });
    void pause;
  }
  const rendered = await ctx.startRendering();
  // Tira o trecho de silêncio (e o atraso do modelo): o áudio volta ao mesmo lugar no tempo.
  const skip = Math.round((pre + (chain.denoised ? DENOISE_LATENCY_S : 0)) * FX_SAMPLE_RATE);
  const outLen = Math.ceil(buf.duration * FX_SAMPLE_RATE);
  const out = new AudioBuffer({ length: outLen, numberOfChannels: 1, sampleRate: FX_SAMPLE_RATE });
  out.copyToChannel(rendered.getChannelData(0).subarray(skip, skip + outLen), 0);
  if (opts.polish) normalize(out);
  return { buffer: out, denoised: chain.denoised };
}
