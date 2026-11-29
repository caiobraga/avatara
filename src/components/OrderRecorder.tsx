"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Grava o vídeo do pedido com o avatar da Anam, no navegador (lib/recording.ts):
 * abre a sessão, o avatar fala o roteiro, um canvas 9:16 recebe o vídeo com o
 * selo "Avatar de IA · #publi", e o MediaRecorder grava o canvas com o áudio do
 * avatar. O fim é a fala terminada mais um trecho de silêncio no áudio.
 */

const OUT_W = 720;
const OUT_H = 1280;
/** Silêncio antes da primeira palavra, para o vídeo não começar cortado. */
const LEAD_MS = 700;
/** Silêncio depois do fim da fala (endOfSpeech) para parar a gravação. */
const TAIL_SILENCE_MS = 700;
/** Sem o aviso de fim da fala: silêncio maior que qualquer pausa entre frases. */
const LONG_SILENCE_MS = 2500;
/** Nível (RMS) abaixo do qual o áudio conta como silêncio. */
const SILENCE_RMS = 0.01;
const CONNECT_TIMEOUT_MS = 25_000;
/**
 * Menos quadros que isso por segundo: o navegador está segurando o desenho (aba
 * coberta ou em segundo plano) e o vídeo sairia travado. A gravação para.
 */
const MIN_FPS = 8;
/** Ordem de preferência: MP4 primeiro (TikTok Shop e Shopee preferem), WebM se o navegador só grava WebM. */
const MIME_TYPES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

type Phase = "idle" | "connecting" | "recording" | "uploading" | "error";

class RecorderError extends Error {}

function pickMimeType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}

/** Recorte 9:16 no centro do quadro da Anam (768×1152). */
function drawFrame(ctx: CanvasRenderingContext2D, video: HTMLVideoElement) {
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

export function OrderRecorder({
  orderId,
  posterUrl,
  first,
  seconds,
}: {
  orderId: string;
  posterUrl: string;
  first: string;
  seconds: number;
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [subtitle, setSubtitle] = useState("");

  useEffect(() => () => cleanupRef.current?.(), []);

  async function record() {
    const video = videoRef.current;
    const audioEl = audioRef.current;
    const canvas = canvasRef.current;
    const mimeType = pickMimeType();
    if (!video || !audioEl || !canvas) return;
    if (!mimeType || typeof canvas.captureStream !== "function") {
      setError("Este navegador não grava vídeo. Use o Chrome ou o Safari atualizados.");
      setPhase("error");
      return;
    }
    setError(null);
    setSubtitle("");
    setPhase("connecting");

    // Criado dentro do clique: o navegador libera o áudio e o AudioContext.
    const audioCtx = new AudioContext();
    let client: import("@anam-ai/js-sdk").AnamClient | null = null;
    let recorder: MediaRecorder | null = null;
    let recordingToken: string | null = null;
    let uploaded = false;
    let frame = 0;
    let fpsCheck: ReturnType<typeof setInterval> | undefined;
    let fail: (err: Error) => void = () => {};
    const failed = new Promise<never>((_, reject) => {
      fail = reject;
    });
    failed.catch(() => {});

    const release = () => {
      cancelAnimationFrame(frame);
      clearInterval(fpsCheck);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", release);
      if (recorder && recorder.state !== "inactive") recorder.stop();
      void client?.stopStreaming().catch(() => {});
      client = null;
      void audioCtx.close().catch(() => {});
      video.srcObject = null;
      audioEl.srcObject = null;
      if (recordingToken && !uploaded) {
        // A aba desistiu: libera o pedido para outra tentativa começar logo.
        void fetch(`/api/orders/${orderId}/recording`, {
          method: "DELETE",
          headers: { "x-recording-token": recordingToken },
          keepalive: true,
        }).catch(() => {});
        recordingToken = null;
      }
    };
    function onHidden() {
      // Em segundo plano, o navegador quase para o desenho do canvas: o vídeo sairia travado.
      if (document.visibilityState === "hidden") fail(new RecorderError("A aba saiu de vista e a gravação parou."));
    }
    cleanupRef.current = release;
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", release);

    try {
      await audioCtx.resume();
      const res = await fetch(`/api/orders/${orderId}/recording`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json().catch(() => ({}))) as {
        sessionToken?: string;
        recordingToken?: string;
        script?: string;
        error?: string;
      };
      if (!res.ok || !data.sessionToken || !data.recordingToken || !data.script) {
        throw new RecorderError(data.error ?? "Não deu para abrir o avatar agora.");
      }
      recordingToken = data.recordingToken;
      const script = data.script;

      const { createClient, AnamEvent, MessageRole } = await import("@anam-ai/js-sdk");
      const c = createClient(data.sessionToken, { disableInputAudio: true });
      client = c;
      let spoken = "";
      let speechEnded = false;
      let finished = false;
      c.addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, (ev) => {
        if (ev.role !== MessageRole.PERSONA) return;
        spoken += ev.content;
        setSubtitle(spoken.slice(-140));
        if (ev.endOfSpeech) speechEnded = true;
        if (ev.interrupted) fail(new RecorderError("O avatar parou de falar no meio."));
      });
      c.addListener(AnamEvent.CONNECTION_CLOSED, () => {
        if (!finished) fail(new RecorderError("A conexão com o avatar caiu."));
      });

      let connectTimer: ReturnType<typeof setTimeout> | undefined;
      const streams = await Promise.race([
        c.stream(),
        failed,
        new Promise<never>((_, reject) => {
          connectTimer = setTimeout(() => reject(new RecorderError("O avatar demorou para conectar.")), CONNECT_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(connectTimer));
      const videoTrack = streams.flatMap((s) => s.getVideoTracks())[0];
      const audioTrack = streams.flatMap((s) => s.getAudioTracks())[0];
      if (!videoTrack || !audioTrack) throw new RecorderError("O avatar não mandou vídeo e áudio.");

      video.srcObject = new MediaStream([videoTrack]);
      audioEl.srcObject = new MediaStream([audioTrack]);
      await Promise.all([video.play(), audioEl.play()]);
      if (!video.videoWidth) {
        await new Promise<void>((resolve) => video.addEventListener("loadedmetadata", () => resolve(), { once: true }));
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) throw new RecorderError("Este navegador não grava vídeo.");
      let drawn = 0;
      const draw = () => {
        drawFrame(ctx, video);
        drawn++;
        frame = requestAnimationFrame(draw);
      };
      draw();
      // Confere a fluidez a cada 2 s enquanto grava.
      let lastDrawn = 0;
      fpsCheck = setInterval(() => {
        const fps = (drawn - lastDrawn) / 2;
        lastDrawn = drawn;
        if (fps < MIN_FPS) fail(new RecorderError("O vídeo travou. Deixe esta aba aberta e na frente, e tente de novo."));
      }, 2000);

      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      audioCtx.createMediaStreamSource(new MediaStream([audioTrack])).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const level = () => {
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const v of samples) sum += v * v;
        return Math.sqrt(sum / samples.length);
      };

      const chunks: Blob[] = [];
      const canvasTrack = canvas.captureStream(30).getVideoTracks()[0];
      recorder = new MediaRecorder(new MediaStream([canvasTrack, audioTrack]), {
        mimeType,
        videoBitsPerSecond: 3_000_000,
        audioBitsPerSecond: 128_000,
      });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder!.onstop = () => resolve();
      });
      recorder.start(1000);
      setPhase("recording");

      await new Promise((r) => setTimeout(r, LEAD_MS));
      const talkStartedAt = Date.now();
      const talk = c.createTalkMessageStream();
      await talk.streamMessageChunk(script, false);
      await talk.endMessage();

      // A capa: um quadro logo depois do começo da fala.
      const thumbnail = new Promise<Blob | null>((resolve) =>
        setTimeout(() => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85), 1500),
      );

      // Espera o avatar terminar: fim da fala e silêncio no áudio, com um teto pelo tamanho do roteiro.
      const deadline = Date.now() + Math.max(20, seconds * 2.5 + 15) * 1000;
      await Promise.race([
        failed,
        new Promise<void>((resolve, reject) => {
          let heard = false;
          let quietSince = 0;
          const tick = setInterval(() => {
            const now = Date.now();
            if (level() > SILENCE_RMS) {
              heard = true;
              quietSince = 0;
            } else if (heard && !quietSince) {
              quietSince = now;
            }
            const quiet = quietSince ? now - quietSince : 0;
            // Sem nível de áudio (o navegador não entregou o áudio remoto ao analisador), o
            // fim da fala mais o tempo estimado do roteiro decidem.
            const blindDone = !heard && speechEnded && now - talkStartedAt > seconds * 1000 + 2000;
            if (blindDone || (heard && (quiet >= (speechEnded ? TAIL_SILENCE_MS : LONG_SILENCE_MS) || now > deadline))) {
              clearInterval(tick);
              resolve();
            } else if (now > deadline) {
              clearInterval(tick);
              reject(new RecorderError("Não ouvimos a voz do avatar. Tente de novo."));
            }
          }, 100);
          failed.catch(() => clearInterval(tick));
        }),
      ]);

      finished = true;
      clearInterval(fpsCheck);
      recorder.stop();
      await stopped;
      cancelAnimationFrame(frame);
      void c.stopStreaming().catch(() => {});
      setPhase("uploading");

      const form = new FormData();
      const type = mimeType.split(";")[0];
      form.set("video", new Blob(chunks, { type }), type === "video/mp4" ? "video.mp4" : "video.webm");
      const thumb = await thumbnail;
      if (thumb) form.set("thumbnail", thumb, "capa.jpg");
      const up = await fetch(`/api/orders/${orderId}/recording`, {
        method: "PUT",
        headers: { "x-recording-token": recordingToken },
        body: form,
      });
      const result = (await up.json().catch(() => ({}))) as { error?: string };
      if (!up.ok) throw new RecorderError(result.error ?? "Não deu para enviar o vídeo.");
      uploaded = true;
      release();
      router.refresh();
    } catch (err) {
      release();
      setError(err instanceof RecorderError ? err.message : "A gravação não terminou. Tente de novo.");
      setPhase("error");
    }
  }

  const busy = phase === "connecting" || phase === "recording" || phase === "uploading";
  return (
    <div className="space-y-3">
      <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-2xl bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar no R2 */}
        <img
          src={posterUrl}
          alt=""
          className={`absolute inset-0 size-full object-cover ${phase === "recording" ? "opacity-0" : "opacity-80"}`}
        />
        <canvas
          ref={canvasRef}
          width={OUT_W}
          height={OUT_H}
          className={`absolute inset-0 size-full ${phase === "recording" ? "opacity-100" : "opacity-0"}`}
        />
        {/* O vídeo e o áudio da Anam tocam aqui; o canvas mostra o que é gravado. */}
        <video ref={videoRef} muted playsInline className="pointer-events-none absolute size-px opacity-0" />
        <audio ref={audioRef} />
        {phase === "recording" && (
          <>
            <span className="absolute right-3 top-3 flex items-center gap-1.5 rounded-full bg-red-600 px-2.5 py-1 text-xs font-semibold text-white">
              <span className="size-2 animate-pulse rounded-full bg-white" /> Gravando
            </span>
            {subtitle && (
              <p className="absolute inset-x-3 bottom-3 rounded-xl bg-black/60 px-3 py-2 text-center text-sm text-white">
                {subtitle}
              </p>
            )}
          </>
        )}
        {(phase === "connecting" || phase === "uploading") && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white">
              {phase === "connecting" ? "Conectando o avatar…" : "Enviando o vídeo…"}
            </span>
          </div>
        )}
      </div>
      {error && <p className="rounded-2xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!busy && (
        <button
          type="button"
          onClick={() => void record()}
          className="w-full rounded-full bg-ink px-4 py-2 text-sm font-medium text-white"
        >
          {phase === "error" ? "Tentar de novo" : "Gravar o vídeo agora"}
        </button>
      )}
      <p className="text-xs text-stone-500">
        O avatar de {first} fala o roteiro (cerca de {seconds} s) e esta página grava. Deixe esta aba aberta e na
        frente até o fim.
      </p>
    </div>
  );
}
