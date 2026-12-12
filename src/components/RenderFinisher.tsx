"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { buttonClass, hintClass } from "@/components/kit";
import { MIN_FPS, OUT_H, OUT_W, drawFrame, pickMimeType } from "./video-frame";

/**
 * Põe o selo "Avatar de IA · #publi" no vídeo que a Anam renderizou
 * (lib/render.ts): baixa o MP4 pela nossa origem, toca num canvas 9:16 com o
 * selo e grava o canvas com o áudio do próprio arquivo, numa taxa alta (é a
 * única recodificação, a partir de um vídeo limpo). O envio é o mesmo da
 * gravação: PUT /api/orders/[id]/recording com o token que o POST de
 * /api/orders/[id]/render devolve. Dura o tempo do vídeo, com a aba na frente.
 */

type Phase = "idle" | "loading" | "recording" | "uploading" | "error";

class FinishError extends Error {}

/** Taxa do vídeo final: o dobro da gravação ao vivo, porque a fonte aqui é limpa. */
const VIDEO_BITS = 6_000_000;

export function RenderFinisher({ orderId, posterUrl }: { orderId: string; posterUrl: string }) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => () => cleanupRef.current?.(), []);

  async function finish() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const mimeType = pickMimeType();
    if (!video || !canvas) return;
    if (!mimeType || typeof canvas.captureStream !== "function") {
      setError("Este navegador não grava vídeo. Abra esta página no Chrome, no Edge ou no Safari atualizado.");
      setPhase("error");
      return;
    }
    setError(null);
    setProgress(0);
    setPhase("loading");

    // Criado dentro do clique: o navegador libera o áudio.
    const audioCtx = new AudioContext();
    let recorder: MediaRecorder | null = null;
    let token: string | null = null;
    let uploaded = false;
    let frame = 0;
    let fpsCheck: ReturnType<typeof setInterval> | undefined;
    let objectUrl: string | null = null;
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
      video.pause();
      video.removeAttribute("src");
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
      void audioCtx.close().catch(() => {});
      if (token && !uploaded) {
        // A aba desistiu: libera o pedido para outra tentativa começar logo.
        void fetch(`/api/orders/${orderId}/recording`, {
          method: "DELETE",
          headers: { "x-recording-token": token },
          keepalive: true,
        }).catch(() => {});
        token = null;
      }
      cleanupRef.current = null;
    };
    function onHidden() {
      if (document.visibilityState === "hidden") fail(new FinishError("A aba saiu de vista e o vídeo parou."));
    }
    cleanupRef.current = release;
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", release);

    try {
      await audioCtx.resume();
      const claim = await fetch(`/api/orders/${orderId}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await claim.json().catch(() => ({}))) as { recordingToken?: string; error?: string };
      if (!claim.ok || !data.recordingToken) throw new FinishError(data.error ?? "Não deu para abrir o vídeo agora.");
      token = data.recordingToken;

      // O arquivo inteiro numa URL local: o canvas pode gravá-lo, e o Safari não pede faixas de bytes.
      const source = await fetch(`/api/orders/${orderId}/render`, { cache: "no-store" });
      if (!source.ok) throw new FinishError("O vídeo da Anam não está mais aqui. Recarregue a página.");
      objectUrl = URL.createObjectURL(await source.blob());
      video.src = objectUrl;
      video.muted = false;
      await new Promise<void>((resolve, reject) => {
        video.addEventListener("loadedmetadata", () => resolve(), { once: true });
        video.addEventListener("error", () => reject(new FinishError("Este navegador não abriu o vídeo.")), { once: true });
      });

      // O áudio do arquivo vai só para a gravação (não toca no alto-falante).
      const audioOut = audioCtx.createMediaStreamDestination();
      audioCtx.createMediaElementSource(video).connect(audioOut);
      const audioTrack = audioOut.stream.getAudioTracks()[0];

      const ctx = canvas.getContext("2d");
      if (!ctx) throw new FinishError("Este navegador não grava vídeo.");
      let drawn = 0;
      const draw = () => {
        drawFrame(ctx, video);
        drawn++;
        if (video.duration) setProgress(Math.min(1, video.currentTime / video.duration));
        frame = requestAnimationFrame(draw);
      };
      draw();

      const chunks: Blob[] = [];
      const canvasTrack = canvas.captureStream(30).getVideoTracks()[0];
      recorder = new MediaRecorder(new MediaStream(audioTrack ? [canvasTrack, audioTrack] : [canvasTrack]), {
        mimeType,
        videoBitsPerSecond: VIDEO_BITS,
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
      await video.play();

      let lastDrawn = 0;
      fpsCheck = setInterval(() => {
        const fps = (drawn - lastDrawn) / 2;
        lastDrawn = drawn;
        if (fps < MIN_FPS) fail(new FinishError("O vídeo travou. Deixe esta aba aberta e na frente, e tente de novo."));
      }, 2000);

      // A capa: um quadro logo depois do começo.
      const thumbnail = new Promise<Blob | null>((resolve) =>
        setTimeout(() => canvas.toBlob((b) => resolve(b), "image/jpeg", 0.85), 1500),
      );
      await Promise.race([failed, new Promise<void>((resolve) => video.addEventListener("ended", () => resolve(), { once: true }))]);

      clearInterval(fpsCheck);
      recorder.stop();
      await stopped;
      cancelAnimationFrame(frame);
      setPhase("uploading");

      const form = new FormData();
      const type = mimeType.split(";")[0];
      form.set("video", new Blob(chunks, { type }), type === "video/mp4" ? "video.mp4" : "video.webm");
      const thumb = await thumbnail;
      if (thumb) form.set("thumbnail", thumb, "capa.jpg");
      const up = await fetch(`/api/orders/${orderId}/recording`, {
        method: "PUT",
        headers: { "x-recording-token": token },
        body: form,
      });
      const result = (await up.json().catch(() => ({}))) as { error?: string };
      if (!up.ok) throw new FinishError(result.error ?? "Não deu para enviar o vídeo.");
      uploaded = true;
      release();
      router.refresh();
    } catch (err) {
      release();
      setError(err instanceof FinishError ? err.message : "O vídeo não terminou. Tente de novo.");
      setPhase("error");
    }
  }

  const busy = phase === "loading" || phase === "recording" || phase === "uploading";
  return (
    <div className="space-y-3">
      <div className="relative mx-auto aspect-[9/16] w-full max-w-[300px] overflow-hidden rounded-3xl bg-black shadow-[0_20px_50px_-25px_rgba(12,13,20,0.6)] ring-1 ring-black/5">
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
        <video ref={videoRef} playsInline className="pointer-events-none absolute size-px opacity-0" />
        {phase === "recording" && (
          <div className="absolute inset-x-3 bottom-3 h-1.5 overflow-hidden rounded-full bg-white/30">
            <div className="h-full bg-white" style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
        {(phase === "loading" || phase === "uploading") && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white">
              {phase === "loading" ? "Abrindo o vídeo…" : "Enviando o vídeo…"}
            </span>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-900 ring-1 ring-red-200">
          {error}
        </p>
      )}
      {!busy && (
        <button
          type="button"
          onClick={() => void finish()}
          className={buttonClass("brand", "md", "w-full")}
        >
          {phase === "error" ? "Tentar de novo" : "Pôr o selo e salvar o vídeo"}
        </button>
      )}
      <p className={hintClass}>
        A Anam já gravou o vídeo em alta qualidade. Falta pôr o selo &quot;Avatar de IA · #publi&quot; no próprio
        arquivo: o vídeo passa uma vez nesta página, sem som. Deixe esta aba aberta e na frente até o fim.
      </p>
    </div>
  );
}
