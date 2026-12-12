"use client";

/**
 * O avatar ao vivo do Estúdio: a sessão da Anam em áudio direto (lib/anam.ts
 * `passthrough`), que o StudioRecorder usa no lugar da câmera. O criador fala
 * e o avatar copia, ao mesmo tempo, a boca e a voz dele.
 * - `openAvatarLive`: abre a sessão do pedido "live_record" (reserva e medida
 *   em lib/live.ts), devolve o vídeo do avatar e bate o /tick a cada 15 s.
 * - `wireAvatarAudio`: manda o microfone à Anam em PCM de 16 kHz, só quando há
 *   voz, e monta o som gravado: o que a Anam devolve, em sincronia com a boca
 *   (sem ele, o microfone com um atraso).
 */

const PCM_RATE = 16000;
/** Voz acima deste nível (RMS) manda áudio para o avatar. */
const VOICE_LEVEL = 0.012;
/** Silêncio por este tempo fecha a fala (endSequence): o avatar volta ao repouso. */
const SILENCE_MS = 700;
/** Áudio guardado antes da voz começar, para não cortar o começo da palavra. */
const PREROLL_SAMPLES = PCM_RATE * 0.25;
/** Pedaços de 100 ms para a Anam. */
const CHUNK_SAMPLES = PCM_RATE / 10;
/** Sem o som da Anam, a voz do microfone entra com este atraso, para casar com a boca. */
const MIC_DELAY_S = 0.6;
const CONNECT_TIMEOUT_MS = 25_000;
const TICK_MS = 15_000;
/** Uma sessão vai até 5 minutos; abrir com menos de 30 s não vale. */
export const AVATAR_SESSION_MAX_SECONDS = 300;
export const AVATAR_MIN_CREDIT_SECONDS = 30;

export interface LiveCredit {
  orderId: string;
  seconds: number;
}

export interface LivePack {
  minutes: number;
  label: string;
  price: string;
  free: boolean;
}

export class AvatarLiveError extends Error {}

export interface AvatarLive {
  /** O vídeo do avatar, já tocando (mudo). */
  video: HTMLVideoElement;
  /** O som da Anam, se ela mandou. */
  audio: MediaStreamTrack | null;
  /** Os segundos que esta sessão pode durar, contados da abertura. */
  maxSeconds: number;
  send(pcm: Uint8Array): void;
  endSequence(): void;
  /** Fecha a sessão e a conta. Repetir é seguro. */
  close(): void;
}

/**
 * Abre o avatar para o pedido `orderId`. `onEnd` avisa, uma vez, quando a sessão
 * acaba sem `close` (a Anam fechou ou o servidor mandou parar).
 */
export async function openAvatarLive(credit: LiveCredit, onEnd: (reason: string) => void): Promise<AvatarLive> {
  const res = await fetch(`/api/live-recording/${credit.orderId}/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = (await res.json().catch(() => ({}))) as { sessionToken?: string; remaining?: number; error?: string };
  if (!res.ok || !data.sessionToken) throw new AvatarLiveError(data.error ?? "Não deu para abrir o avatar agora.");

  let closed = false;
  const cleanups: (() => void)[] = [];
  const closeAccount = () => {
    void fetch(`/api/live-recording/${credit.orderId}/tick`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ close: true }),
      keepalive: true,
    }).catch(() => {});
  };
  const close = () => {
    if (closed) return;
    closed = true;
    for (const f of cleanups.splice(0).reverse()) {
      try {
        f();
      } catch {}
    }
  };
  const end = (reason: string) => {
    if (closed) return;
    close();
    onEnd(reason);
  };
  cleanups.push(closeAccount);

  try {
    const { createClient, AnamEvent } = await import("@anam-ai/js-sdk");
    const client = createClient(data.sessionToken, { disableInputAudio: true });
    cleanups.push(() => void client.stopStreaming().catch(() => {}));
    client.addListener(AnamEvent.CONNECTION_CLOSED, () => end("A sessão do avatar terminou."));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const streams = await Promise.race([
      client.stream(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new AvatarLiveError("O avatar demorou para conectar. Tente de novo.")), CONNECT_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    const videoTrack = streams.flatMap((s) => s.getVideoTracks())[0];
    const audio = streams.flatMap((s) => s.getAudioTracks())[0] ?? null;
    if (!videoTrack) throw new AvatarLiveError("O avatar não mandou vídeo.");
    const input = client.createAgentAudioInputStream({ encoding: "pcm_s16le", sampleRate: PCM_RATE, channels: 1 });

    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([videoTrack]);
    await video.play();
    if (!video.videoWidth) await new Promise<void>((r) => video.addEventListener("loadedmetadata", () => r(), { once: true }));

    const tick = setInterval(async () => {
      const r = await fetch(`/api/live-recording/${credit.orderId}/tick`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }).catch(() => null);
      const body = (await r?.json().catch(() => null)) as { stop?: string } | null;
      if (body?.stop) end(body.stop);
    }, TICK_MS);
    cleanups.push(() => clearInterval(tick));
    const onHide = () => closeAccount();
    window.addEventListener("pagehide", onHide);
    cleanups.push(() => window.removeEventListener("pagehide", onHide));

    return {
      video,
      audio,
      maxSeconds: Math.min(data.remaining ?? credit.seconds, AVATAR_SESSION_MAX_SECONDS),
      send: (pcm) => !closed && input.sendAudioChunk(pcm),
      endSequence: () => !closed && input.endSequence(),
      close,
    };
  } catch (err) {
    close();
    throw err;
  }
}

export interface AvatarAudio {
  /** O som para gravar: o do avatar, ou o microfone com atraso se a Anam não mandar som. */
  dest: MediaStreamAudioDestinationNode;
  /** O medidor do microfone. */
  meter: AnalyserNode;
  /** Liga (ou troca) o microfone. */
  setMic(stream: MediaStream): void;
  /** Fecha a fala que estiver aberta. */
  flush(): void;
  stop(): void;
}

/** Liga o microfone ao avatar e monta o som gravado. `onTalking` diz quando o criador fala. */
export function wireAvatarAudio(ac: AudioContext, live: AvatarLive, onTalking: (talking: boolean) => void): AvatarAudio {
  const dest = ac.createMediaStreamDestination();
  const micIn = ac.createGain();
  const meter = ac.createAnalyser();
  meter.fftSize = 1024;
  micIn.connect(meter);
  const micGain = ac.createGain();
  const delay = ac.createDelay(2);
  delay.delayTime.value = MIC_DELAY_S;
  micIn.connect(delay).connect(micGain).connect(dest);

  let avatarAnalyser: AnalyserNode | null = null;
  let avatarGain: GainNode | null = null;
  if (live.audio) {
    avatarGain = ac.createGain();
    avatarAnalyser = ac.createAnalyser();
    const src = ac.createMediaStreamSource(new MediaStream([live.audio]));
    src.connect(avatarGain).connect(dest);
    src.connect(avatarAnalyser);
    micGain.gain.value = 0;
  }
  const levels = new Float32Array(2048);
  let avatarPeak = 0;
  let spokenSamples = 0;
  let decided = !avatarAnalyser;

  const ratio = ac.sampleRate / PCM_RATE;
  let pos = 0;
  let last = 0;
  const pre: Int16Array[] = [];
  let preLen = 0;
  const pending: number[] = [];
  let speaking = false;
  let lastVoice = 0;
  const send = (all = false) => {
    while (pending.length >= CHUNK_SAMPLES || (all && pending.length > 0)) {
      const part = pending.splice(0, CHUNK_SAMPLES);
      live.send(new Uint8Array(Int16Array.from(part).buffer));
    }
  };
  const flush = () => {
    if (!speaking) return;
    send(true);
    live.endSequence();
    speaking = false;
    onTalking(false);
  };

  const proc = ac.createScriptProcessor(1024, 1, 1);
  const mute = ac.createGain();
  mute.gain.value = 0;
  micIn.connect(proc);
  proc.connect(mute).connect(ac.destination);
  proc.onaudioprocess = (e) => {
    const data = e.inputBuffer.getChannelData(0);
    let sum = 0;
    for (const v of data) sum += v * v;
    const rms = Math.sqrt(sum / data.length);
    // Para 16 kHz, interpolando entre amostras (o fim de um bloco continua no seguinte).
    const out: number[] = [];
    while (pos < data.length) {
      const i = Math.floor(pos);
      const a = i === 0 ? last : data[i - 1];
      const b = data[i];
      out.push(Math.max(-32768, Math.min(32767, Math.round((a + (b - a) * (pos - i)) * 32767))));
      pos += ratio;
    }
    pos -= data.length;
    last = data[data.length - 1];
    const now = performance.now();
    if (rms > VOICE_LEVEL) {
      lastVoice = now;
      if (!speaking) {
        speaking = true;
        onTalking(true);
        for (const p of pre) pending.push(...p);
        pre.length = 0;
        preLen = 0;
      }
    }
    if (speaking) {
      pending.push(...out);
      spokenSamples += out.length;
      send();
      if (now - lastVoice > SILENCE_MS) flush();
    } else {
      const chunk = Int16Array.from(out);
      pre.push(chunk);
      preLen += chunk.length;
      while (preLen > PREROLL_SAMPLES && pre.length > 1) preLen -= pre.shift()!.length;
    }
    // Depois de uns 2,5 s de fala: se a Anam não devolve som, a gravação usa o microfone com atraso.
    if (!decided && avatarAnalyser) {
      avatarAnalyser.getFloatTimeDomainData(levels);
      for (const v of levels) avatarPeak = Math.max(avatarPeak, Math.abs(v));
      if (spokenSamples > PCM_RATE * 2.5) {
        decided = true;
        if (avatarPeak < 0.004) {
          avatarGain!.gain.value = 0;
          micGain.gain.value = 1;
          console.warn("live_record: sem som da Anam; gravando o microfone com atraso");
        }
      }
    }
  };

  let micSrc: MediaStreamAudioSourceNode | null = null;
  return {
    dest,
    meter,
    setMic(stream) {
      micSrc?.disconnect();
      micSrc = ac.createMediaStreamSource(stream);
      micSrc.connect(micIn);
    },
    flush,
    stop() {
      proc.onaudioprocess = null;
      proc.disconnect();
      micSrc?.disconnect();
      micSrc = null;
    },
  };
}
