"use client";

import { downsampleToInt16, PASSTHROUGH_RATE, rms } from "@/lib/studio";

/**
 * O avatar da Anam falando com a voz da própria pessoa: o microfone vira PCM de
 * 16 bits (24 kHz, mono) e vai para a sessão em modo "audio passthrough"; a Anam
 * devolve o vídeo com a boca sincronizada, uns 0,5 s depois.
 *
 * Entre uma fala e outra, a sequência é fechada (endSequence) e o avatar volta a
 * ficar parado. A primeira fala de cada sequência espera 480 ms de áudio na Anam.
 */

type Client = import("@anam-ai/js-sdk").AnamClient;
type AudioInput = ReturnType<Client["createAgentAudioInputStream"]>;

/** Acima disso é fala (raiz da média dos quadrados, de 0 a 1). */
const SPEECH_RMS = 0.012;
/** Silêncio por mais tempo que isso fecha a sequência. */
const HANGOVER_MS = 900;
/** Áudio guardado antes do começo da fala, para não comer a primeira sílaba. */
const PREROLL_MS = 200;

const WORKLET = `class Tap extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}process(i){const c=i[0]&&i[0][0];if(c){for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===this.b.length){this.port.postMessage(this.b.slice(0));this.n=0}}}return true}}registerProcessor("pcm-tap",Tap)`;

export interface PassthroughOptions {
  creatorId: string;
  outfitId: string | null;
  /** id do <video> onde o avatar aparece (fica mudo: a pessoa não ouve a própria voz atrasada). */
  videoId: string;
  onLive: (video: MediaStream) => void;
  onAudio: (audio: MediaStream) => void;
  onClosed: (reason: string) => void;
}

export class PassthroughAvatar {
  private client: Client | null = null;
  private input: AudioInput | null = null;
  private tap: AudioWorkletNode | null = null;
  private sink: GainNode | null = null;
  private closed = false;
  private speaking = false;
  private lastVoice = 0;
  private preroll: Float32Array[] = [];
  private carry = { pos: 0 };
  /** Para a tela: há fala agora. */
  onSpeaking?: (on: boolean) => void;

  constructor(private opts: PassthroughOptions) {}

  async open(): Promise<void> {
    const res = await fetch("/api/avatar/passthrough", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ creatorId: this.opts.creatorId, outfitId: this.opts.outfitId }),
    });
    const data = (await res.json().catch(() => ({}))) as { sessionToken?: string; error?: string };
    if (!res.ok || !data.sessionToken) throw new Error(data.error ?? "Não deu para abrir o avatar.");
    const { createClient, AnamEvent } = await import("@anam-ai/js-sdk");
    if (this.closed) return;
    const c = createClient(data.sessionToken, { disableInputAudio: true });
    c.addListener(AnamEvent.VIDEO_STREAM_STARTED, (stream) => this.opts.onLive(stream));
    c.addListener(AnamEvent.AUDIO_STREAM_STARTED, (stream) => this.opts.onAudio(stream));
    c.addListener(AnamEvent.CONNECTION_CLOSED, (reason) => {
      if (this.client !== c) return;
      this.client = null;
      this.input = null;
      if (!this.closed) this.opts.onClosed(String(reason).endsWith("NORMAL") ? "A sessão do avatar terminou." : "A conexão do avatar caiu.");
    });
    const video = document.getElementById(this.opts.videoId) as HTMLVideoElement | null;
    if (video) video.muted = true;
    await c.streamToVideoElement(this.opts.videoId);
    if (this.closed) {
      await c.stopStreaming().catch(() => undefined);
      return;
    }
    this.client = c;
    this.input = c.createAgentAudioInputStream({ encoding: "pcm_s16le", sampleRate: PASSTHROUGH_RATE, channels: 1 });
  }

  get live() {
    return Boolean(this.client && this.input);
  }

  /** Liga o microfone (um nó do AudioContext da gravação) à boca do avatar. */
  async attachMic(ctx: AudioContext, mic: AudioNode): Promise<void> {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    try {
      await ctx.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    const tap = new AudioWorkletNode(ctx, "pcm-tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1 });
    // Ligado ao destino com volume zero: sem isso o navegador pode não processar o nó.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    mic.connect(tap);
    tap.connect(sink).connect(ctx.destination);
    const chunkMs = (2048 / ctx.sampleRate) * 1000;
    const maxPreroll = Math.ceil(PREROLL_MS / chunkMs);
    tap.port.onmessage = (e: MessageEvent<Float32Array>) => this.onChunk(e.data, ctx.sampleRate, maxPreroll);
    this.tap = tap;
    this.sink = sink;
  }

  private onChunk(chunk: Float32Array, rate: number, maxPreroll: number) {
    const input = this.input;
    if (!input) return;
    const now = performance.now();
    const loud = rms(chunk) > SPEECH_RMS;
    if (loud) this.lastVoice = now;
    if (!this.speaking) {
      this.preroll.push(chunk);
      if (this.preroll.length > maxPreroll) this.preroll.shift();
      if (!loud) return;
      this.speaking = true;
      this.onSpeaking?.(true);
      this.carry = { pos: 0 };
      for (const c of this.preroll) this.send(input, c, rate);
      this.preroll = [];
      return;
    }
    this.send(input, chunk, rate);
    if (now - this.lastVoice > HANGOVER_MS) {
      this.speaking = false;
      this.onSpeaking?.(false);
      try {
        input.endSequence();
      } catch {
        // A sessão caiu no meio: o CONNECTION_CLOSED avisa.
      }
    }
  }

  private send(input: AudioInput, chunk: Float32Array, rate: number) {
    const pcm = downsampleToInt16(chunk, rate, PASSTHROUGH_RATE, this.carry);
    try {
      input.sendAudioChunk(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    } catch {
      // Idem.
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.tap) {
      this.tap.port.onmessage = null;
      this.tap.disconnect();
    }
    this.sink?.disconnect();
    this.tap = null;
    this.sink = null;
    const c = this.client;
    this.client = null;
    this.input = null;
    if (c) await c.stopStreaming().catch(() => undefined);
  }
}
