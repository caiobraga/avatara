"use client";

/**
 * Gravar com o avatar no Estúdio, de dois jeitos (`source`):
 * - "script": o criador escreve o roteiro e o avatar fala com a voz dele (a
 *   clonada, `anamVoiceId`), pela sessão da Anam com `talk`; a gravação para
 *   sozinha quando o avatar termina de falar.
 * - "mic": enquanto o criador fala, o avatar mexe a boca com a voz dele, na
 *   hora (Anam em áudio direto, lib/anam.ts `passthrough`).
 * Esta página grava o avatar (sozinho, ou no canto por cima da tela). O microfone vai à Anam em PCM de 16 kHz, só quando há voz; o som
 * gravado é o que a Anam devolve, em sincronia com a boca (sem ele, a voz do
 * microfone com um atraso). Os minutos são do pedido "live_record", reservados
 * e medidos pela Anam como os da live (lib/live.ts). A gravação vai para
 * Vídeos (POST /api/recordings).
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { createLiveRecordOrderAction } from "@/app/actions";
import { buttonClass, hintClass, inputClass, labelClass } from "@/components/kit";
import { drawCover } from "@/components/creator/AvatarVoice";
import { OUT_H, OUT_W, drawFrame, pickMimeType } from "@/components/video-frame";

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
/** O quadro do avatar por cima da tela: largura em fração da tela, em pé (2:3, como a Anam). */
const BOX_SHARE = 0.28;
/** O roteiro: o mínimo e o máximo de caracteres (uns 5 min de fala no máximo). */
export const SCRIPT_MIN = 10;
export const SCRIPT_MAX = 4000;
/** O som do avatar acima deste nível (RMS) conta como fala. */
const AVATAR_VOICE_LEVEL = 0.01;
/** Silêncio do avatar, depois de falar, por este tempo: o roteiro acabou. */
const SCRIPT_END_SILENCE_MS = 2200;
/** Sem som do avatar por este tempo depois do `talk`: algo deu errado. */
const SCRIPT_START_TIMEOUT_MS = 20_000;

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

type Mode = "avatar" | "screen";
export type LiveSource = "script" | "mic";

function mmss(s: number): string {
  const v = Math.max(0, Math.floor(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
}

/** O selo de IA, do mesmo jeito do vídeo do avatar, em qualquer escala. */
function drawSeal(g: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  const label = "Avatar de IA · #publi";
  g.font = `600 ${Math.round(30 * scale)}px system-ui, -apple-system, sans-serif`;
  const w = g.measureText(label).width + 36 * scale;
  g.fillStyle = "rgba(0, 0, 0, 0.55)";
  g.beginPath();
  g.roundRect(x, y, w, 52 * scale, 26 * scale);
  g.fill();
  g.fillStyle = "#ffffff";
  g.textBaseline = "middle";
  g.fillText(label, x + 18 * scale, y + 27 * scale);
}

class StopError extends Error {}

export function LiveAvatarRecorder({
  creatorId,
  credits,
  packs,
  source = "mic",
}: {
  creatorId: string;
  credits: LiveCredit[];
  packs: LivePack[];
  source?: LiveSource;
}) {
  const scripted = source === "script";
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stopRef = useRef<((reason?: string) => void) | null>(null);
  const [mode, setMode] = useState<Mode>("avatar");
  const [phase, setPhase] = useState<"idle" | "connecting" | "recording" | "saving">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [limit, setLimit] = useState(0);
  const [talking, setTalking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [script, setScript] = useState("");
  const [buying, startBuying] = useTransition();
  const total = credits.reduce((n, c) => n + c.seconds, 0);
  const credit = credits.find((c) => c.seconds >= 30);

  useEffect(() => () => stopRef.current?.("Você saiu da página."), []);

  function buy(minutes: number) {
    setError(null);
    startBuying(async () => {
      const r = await createLiveRecordOrderAction(creatorId, minutes);
      if (r?.error) setError(r.error);
      else router.refresh();
    });
  }

  async function start() {
    if (!credit) return;
    const text = script.trim();
    if (scripted && text.length < SCRIPT_MIN) {
      setError("Escreva o que o avatar vai falar (pelo menos uma frase).");
      return;
    }
    setError(null);
    setNote(null);
    setElapsed(0);
    setPhase("connecting");
    const cleanups: (() => void)[] = [];
    let stopping = false;
    let tick: ReturnType<typeof setInterval> | undefined;
    const close = () => {
      void fetch(`/api/live-recording/${credit.orderId}/tick`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ close: true }),
        keepalive: true,
      }).catch(() => {});
    };
    const cleanup = () => {
      clearInterval(tick);
      for (const f of cleanups.splice(0).reverse()) {
        try {
          f();
        } catch {}
      }
    };
    let opened = false;
    try {
      // No roteiro, a voz é a do avatar: sem microfone.
      const mic = scripted
        ? null
        : await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
      if (mic) cleanups.push(() => mic.getTracks().forEach((t) => t.stop()));
      let screen: MediaStream | null = null;
      if (mode === "screen") {
        screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
        cleanups.push(() => screen!.getTracks().forEach((t) => t.stop()));
      }
      const mimeType = pickMimeType();
      if (!mimeType) throw new StopError("Este navegador não grava vídeo. Use o Chrome ou o Edge.");

      const res = await fetch(`/api/live-recording/${credit.orderId}/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(scripted ? { script: true } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as { sessionToken?: string; remaining?: number; error?: string };
      if (!res.ok || !data.sessionToken) throw new StopError(data.error ?? "Não deu para abrir o avatar agora.");
      opened = true;
      cleanups.push(close);
      const max = Math.min(data.remaining ?? credit.seconds, 300) - 2;
      setLimit(max);

      const { createClient, AnamEvent } = await import("@anam-ai/js-sdk");
      const client = createClient(data.sessionToken, { disableInputAudio: true });
      cleanups.push(() => void client.stopStreaming().catch(() => {}));
      client.addListener(AnamEvent.CONNECTION_CLOSED, () => {
        if (!stopping) stopRef.current?.("A sessão do avatar terminou. O que foi gravado ficou salvo.");
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const streams = await Promise.race([
        client.stream(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new StopError("O avatar demorou para conectar. Tente de novo.")), CONNECT_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      const videoTrack = streams.flatMap((s) => s.getVideoTracks())[0];
      const avatarAudio = streams.flatMap((s) => s.getAudioTracks())[0] ?? null;
      if (!videoTrack) throw new StopError("O avatar não mandou vídeo.");
      if (scripted && !avatarAudio) throw new StopError("O avatar não mandou som. Tente de novo.");
      const input = mic ? client.createAgentAudioInputStream({ encoding: "pcm_s16le", sampleRate: PCM_RATE, channels: 1 }) : null;

      const avatar = document.createElement("video");
      avatar.muted = true;
      avatar.playsInline = true;
      avatar.srcObject = new MediaStream([videoTrack]);
      // O som da Anam fica mudo na sala (o microfone ouviria e mandaria de volta), mas segue para a gravação.
      // No roteiro também: a prévia é o vídeo salvo, que tem o som.
      const audioEl = document.createElement("audio");
      audioEl.muted = true;
      if (avatarAudio) audioEl.srcObject = new MediaStream([avatarAudio]);
      await Promise.all([avatar.play(), avatarAudio ? audioEl.play() : Promise.resolve()]);
      if (!avatar.videoWidth) await new Promise<void>((r) => avatar.addEventListener("loadedmetadata", () => r(), { once: true }));

      let screenVideo: HTMLVideoElement | null = null;
      if (screen) {
        screenVideo = document.createElement("video");
        screenVideo.muted = true;
        screenVideo.playsInline = true;
        screenVideo.srcObject = screen;
        await screenVideo.play();
        if (!screenVideo.videoWidth) await new Promise<void>((r) => screenVideo!.addEventListener("loadedmetadata", () => r(), { once: true }));
        screen.getVideoTracks()[0]?.addEventListener("ended", () => stopRef.current?.());
      }

      const c = canvasRef.current!;
      if (screenVideo) {
        const scale = Math.min(1, 1920 / screenVideo.videoWidth);
        c.width = Math.round(screenVideo.videoWidth * scale) & ~1;
        c.height = Math.round(screenVideo.videoHeight * scale) & ~1;
      } else {
        c.width = OUT_W;
        c.height = OUT_H;
      }
      const g = c.getContext("2d")!;
      const draw = () => {
        if (!screenVideo) return drawFrame(g, avatar);
        g.drawImage(screenVideo, 0, 0, c.width, c.height);
        const w = Math.round(c.width * BOX_SHARE);
        const h = Math.round(w * 1.5);
        const m = Math.round(c.width * 0.02);
        const x = c.width - w - m;
        const y = c.height - h - m;
        drawCover(g, avatar, x, y, w, h);
        drawSeal(g, x + w * 0.05, y + w * 0.05, (w / OUT_W) * 1.4);
      };

      // Áudio: o relógio do desenho (segue com a aba em segundo plano), o microfone para a Anam e o som gravado.
      const ac = new AudioContext();
      cleanups.push(() => void ac.close());
      await ac.resume();
      const dest = ac.createMediaStreamDestination();
      const micSrc = mic ? ac.createMediaStreamSource(mic) : null;
      const micGain = ac.createGain();
      if (micSrc) {
        const delay = ac.createDelay(2);
        delay.delayTime.value = MIC_DELAY_S;
        micSrc.connect(delay).connect(micGain).connect(dest);
      }
      let avatarAnalyser: AnalyserNode | null = null;
      let avatarGain: GainNode | null = null;
      let avatarSrc: MediaStreamAudioSourceNode | null = null;
      if (avatarAudio) {
        avatarGain = ac.createGain();
        avatarAnalyser = ac.createAnalyser();
        avatarSrc = ac.createMediaStreamSource(new MediaStream([avatarAudio]));
        avatarSrc.connect(avatarGain).connect(dest);
        avatarSrc.connect(avatarAnalyser);
        micGain.gain.value = 0;
      }
      const levels = new Float32Array(2048);
      let avatarPeak = 0;
      let spokenSamples = 0;
      let decided = !avatarAudio || scripted;
      // O roteiro: quando o avatar começou e parou de falar.
      let talkSentAt = 0;
      let heardAt = 0;
      let lastAvatarVoice = 0;

      const ratio = ac.sampleRate / PCM_RATE;
      let pos = 0;
      let last = 0;
      const pre: Int16Array[] = [];
      let preLen = 0;
      const pending: number[] = [];
      let speaking = false;
      let lastVoice = 0;
      const send = (flush = false) => {
        while (pending.length >= CHUNK_SAMPLES || (flush && pending.length > 0)) {
          const part = pending.splice(0, CHUNK_SAMPLES);
          input?.sendAudioChunk(new Uint8Array(Int16Array.from(part).buffer));
        }
      };
      const proc = ac.createScriptProcessor(1024, 1, 1);
      const mute = ac.createGain();
      mute.gain.value = 0;
      (micSrc ?? avatarSrc)?.connect(proc);
      proc.connect(mute).connect(ac.destination);
      /** No roteiro: acompanha a fala do avatar e para a gravação quando ela acaba. */
      const followScript = () => {
        if (!avatarAnalyser || !talkSentAt) return;
        avatarAnalyser.getFloatTimeDomainData(levels);
        let sum = 0;
        for (const v of levels) sum += v * v;
        const now = performance.now();
        if (Math.sqrt(sum / levels.length) > AVATAR_VOICE_LEVEL) {
          lastAvatarVoice = now;
          if (!heardAt) {
            heardAt = now;
            setTalking(true);
          }
        }
        if (heardAt && now - lastAvatarVoice > SCRIPT_END_SILENCE_MS) {
          setTalking(false);
          stopRef.current?.("O avatar terminou o roteiro.");
        } else if (!heardAt && now - talkSentAt > SCRIPT_START_TIMEOUT_MS) {
          stopRef.current?.("O avatar não começou a falar. Tente de novo.");
        }
      };
      proc.onaudioprocess = (e) => {
        draw();
        if (!input) return followScript();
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
          const v = a + (b - a) * (pos - i);
          out.push(Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
          pos += ratio;
        }
        pos -= data.length;
        last = data[data.length - 1];
        const now = performance.now();
        if (rms > VOICE_LEVEL) {
          lastVoice = now;
          if (!speaking) {
            speaking = true;
            setTalking(true);
            for (const p of pre) pending.push(...p);
            pre.length = 0;
            preLen = 0;
          }
        }
        if (speaking) {
          pending.push(...out);
          spokenSamples += out.length;
          send();
          if (now - lastVoice > SILENCE_MS) {
            send(true);
            input.endSequence();
            speaking = false;
            setTalking(false);
          }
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
      cleanups.push(() => {
        proc.onaudioprocess = null;
        proc.disconnect();
      });

      const parts: Blob[] = [];
      const rec = new MediaRecorder(new MediaStream([...c.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]), {
        mimeType,
        videoBitsPerSecond: 2_000_000,
        audioBitsPerSecond: 128_000,
      });
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
      rec.start(1000);
      const began = performance.now();
      setPhase("recording");
      if (scripted) {
        // Um instante de avatar parado antes da fala, como numa gravação de verdade.
        await new Promise((r) => setTimeout(r, 600));
        talkSentAt = performance.now();
        client.talk(text).catch(() => stopRef.current?.("O avatar não recebeu o roteiro. Tente de novo."));
      }

      const clock = setInterval(() => {
        const s = (performance.now() - began) / 1000;
        setElapsed(s);
        if (s >= max) stopRef.current?.("O tempo desta sessão acabou. A gravação ficou salva.");
      }, 250);
      cleanups.push(() => clearInterval(clock));
      tick = setInterval(async () => {
        const r = await fetch(`/api/live-recording/${credit.orderId}/tick`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }).catch(() => null);
        const body = (await r?.json().catch(() => null)) as { stop?: string } | null;
        if (body?.stop) stopRef.current?.(body.stop);
      }, TICK_MS);
      const onHide = () => close();
      window.addEventListener("pagehide", onHide);
      cleanups.push(() => window.removeEventListener("pagehide", onHide));

      await new Promise<string | undefined>((resolve) => {
        stopRef.current = (reason) => {
          if (stopping) return;
          stopping = true;
          resolve(reason);
        };
      }).then((reason) => reason && setNote(reason));
      if (speaking && input) {
        send(true);
        input.endSequence();
      }
      setTalking(false);
      const seconds = Math.round((performance.now() - began) / 1000);
      rec.stop();
      await stopped;
      stopRef.current = null;
      cleanup();
      // No roteiro, sem a fala do avatar não há o que salvar.
      if (seconds < 2 || (scripted && !heardAt)) {
        setPhase("idle");
        router.refresh();
        return;
      }

      setPhase("saving");
      const blob = new Blob(parts, { type: mimeType.split(";")[0] });
      const day = new Date().toLocaleDateString("pt-BR", { day: "numeric", month: "short" });
      const q = new URLSearchParams({
        creatorId,
        title: `${scripted ? "Roteiro com o avatar" : "Ao vivo com o avatar"} · ${day}`,
        seconds: String(seconds),
        layout: JSON.stringify({ kind: "upload" }),
      });
      const up = await fetch(`/api/recordings?${q}`, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      const saved = (await up.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!up.ok || !saved.id) throw new StopError(saved.error ?? "Gravou, mas não deu para salvar o vídeo. Tente de novo.");
      router.push(`/criador/videos/${saved.id}`);
    } catch (err) {
      stopping = true;
      stopRef.current = null;
      cleanup();
      if (!opened) setNote(null);
      setPhase("idle");
      const name = err instanceof DOMException ? err.name : "";
      setError(
        name === "NotAllowedError"
          ? "O navegador não deixou usar o microfone ou a tela. Libere nas permissões do site e tente de novo."
          : err instanceof StopError
            ? err.message
            : "Não deu para gravar agora. Tente de novo.",
      );
      router.refresh();
    }
  }

  const busy = phase !== "idle";
  return (
    <div className="grid gap-4">
      {credit || busy ? (
        <>
          <p className="text-sm text-ink">
            Você tem <strong className="tabular-nums">{mmss(total)}</strong> para gravar com o avatar. Cada gravação vai até 5
            minutos; o tempo só conta com o avatar no ar.
          </p>
          {scripted && !busy && (
            <label className="grid gap-1.5">
              <span className={labelClass}>O que o avatar vai falar</span>
              <textarea
                value={script}
                onChange={(e) => setScript(e.target.value.slice(0, SCRIPT_MAX))}
                rows={6}
                maxLength={SCRIPT_MAX}
                placeholder="Oi, pessoal! Hoje eu vou mostrar…"
                className={inputClass}
              />
              <span className={hintClass}>
                {script.trim().length}/{SCRIPT_MAX} caracteres. Escreva como você fala: o avatar lê com a sua voz.
              </span>
            </label>
          )}
          {!busy && (
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Como gravar">
              {(
                [
                  ["avatar", "Só o avatar"],
                  ["screen", "Tela + avatar no canto"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  onClick={() => setMode(m)}
                  className={buttonClass(mode === m ? "primary" : "ghost", "sm")}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <canvas
            ref={canvasRef}
            className={busy && phase !== "saving" ? "mx-auto max-h-[28rem] max-w-full rounded-2xl bg-black" : "hidden"}
          />
          {phase === "recording" && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="flex items-center gap-2 font-semibold text-rose-700">
                <span className="size-2.5 animate-pulse rounded-full bg-rose-500" aria-hidden /> Gravando{" "}
                <span className="tabular-nums">
                  {mmss(elapsed)} / {mmss(limit)}
                </span>
              </span>
              <span className="text-muted">
                {scripted
                  ? talking
                    ? "O avatar está falando o roteiro"
                    : "O avatar vai começar a falar"
                  : talking
                    ? "O avatar está falando com a sua voz"
                    : "Fale: o avatar acompanha"}
              </span>
            </div>
          )}
          {phase === "idle" ? (
            <button
              type="button"
              onClick={start}
              disabled={!credit || (scripted && script.trim().length < SCRIPT_MIN)}
              className={buttonClass("primary", "sm")}
            >
              {scripted ? "Gravar o avatar falando" : "Começar a gravar ao vivo"}
            </button>
          ) : phase === "recording" ? (
            <button type="button" onClick={() => stopRef.current?.()} className={buttonClass("primary", "sm")}>
              Parar e salvar
            </button>
          ) : (
            <p className="text-sm text-muted">{phase === "connecting" ? "Abrindo o seu avatar…" : "Salvando o vídeo…"}</p>
          )}
          <p className={hintClass}>
            {scripted
              ? "A gravação para sozinha quando o avatar termina o roteiro. O vídeo sai com o selo de IA, em Vídeos."
              : "Use fone de ouvido se puder. O avatar acompanha a sua voz com meio segundo de atraso; o vídeo salvo já sai sincronizado, com o selo de IA, em Vídeos."}
          </p>
        </>
      ) : (
        <>
          <p className="text-sm text-ink">
            Escolha quantos minutos quer. Os grátis do mês entram primeiro; o que passar é pago por Pix, só o minuto de
            plataforma.
          </p>
          <div className="flex flex-wrap gap-2">
            {packs.map((p) => (
              <button
                key={p.minutes}
                type="button"
                disabled={buying}
                onClick={() => buy(p.minutes)}
                className={buttonClass("ghost", "sm")}
              >
                {p.label} · {p.free ? "grátis" : p.price}
              </button>
            ))}
          </div>
        </>
      )}
      {note && <p className="text-sm text-ink">{note}</p>}
      {error && <p className="text-sm text-rose-700">{error}</p>}
    </div>
  );
}
