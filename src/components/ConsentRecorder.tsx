"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

/**
 * Grava o vídeo do avatar no navegador (câmera frontal + microfone): primeiro a
 * frase de consentimento, depois uma fala livre. Manda três partes: o vídeo
 * (prova do consentimento e treino do gêmeo da HeyGen), o áudio sozinho (para
 * a transcrição) e um quadro em JPEG (vira a foto do avatar). Nada sai do aparelho antes de a
 * pessoa rever e tocar em "Enviar".
 */

type Phase = "idle" | "camera" | "recording" | "recorded" | "sending" | "done";

interface Recording {
  video: Blob;
  audio: Blob | null;
  frame: Blob;
  url: string;
  seconds: number;
}

type ConsentResponse =
  | { status: "accepted"; next: string; notice?: string }
  | { status: "rejected"; reason: string; retryPath: string }
  | { status: "review"; next: string }
  | { error: string };

function pickType(candidates: string[]): string | undefined {
  return candidates.find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
}

function grabFrame(video: HTMLVideoElement): Promise<Blob | null> {
  const width = Math.min(video.videoWidth, 1280);
  if (!width) return Promise.resolve(null);
  const height = Math.round((video.videoHeight * width) / video.videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")?.drawImage(video, 0, 0, width, height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
}

function stopped(rec: MediaRecorder): Promise<void> {
  return new Promise((resolve) => {
    if (rec.state === "inactive") resolve();
    else rec.addEventListener("stop", () => resolve(), { once: true });
  });
}

export function ConsentRecorder({
  token,
  statement,
  talk,
  maxSeconds,
  minSeconds,
}: {
  token: string;
  statement: string;
  talk: string;
  maxSeconds: number;
  minSeconds: number;
}) {
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordersRef = useRef<{
    video: MediaRecorder;
    audio: MediaRecorder | null;
    videoChunks: Blob[];
    audioChunks: Blob[];
  } | null>(null);
  const frameRef = useRef<Blob | null>(null);
  const startedRef = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "ok" | "info"; text: string } | null>(null);
  const [retryPath, setRetryPath] = useState<string | null>(null);

  // Desliga a câmera ao sair da página.
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);
  useEffect(() => () => (recording ? URL.revokeObjectURL(recording.url) : undefined), [recording]);

  async function openCamera() {
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      setPhase("camera");
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setMessage({
        tone: "error",
        text: "Não conseguimos abrir a câmera e o microfone. Libere o acesso no navegador, ou grave no celular pelo QR code.",
      });
    }
  }

  async function finish() {
    const recs = recordersRef.current;
    if (!recs) return;
    recordersRef.current = null;
    const seconds = (Date.now() - startedRef.current) / 1000;
    const { videoChunks, audioChunks } = recs;
    if (!frameRef.current && videoRef.current) frameRef.current = await grabFrame(videoRef.current);
    recs.video.stop();
    recs.audio?.stop();
    await Promise.all([stopped(recs.video), recs.audio ? stopped(recs.audio) : null]);
    const video = new Blob(videoChunks, { type: recs.video.mimeType.split(";")[0] });
    const audio = recs.audio && audioChunks.length ? new Blob(audioChunks, { type: recs.audio.mimeType.split(";")[0] }) : null;
    const frame = frameRef.current;
    if (!frame || video.size === 0) {
      setPhase("camera");
      setMessage({ tone: "error", text: "A gravação não funcionou neste navegador. Tente de novo ou use o celular." });
      return;
    }
    setRecording({ video, audio, frame, url: URL.createObjectURL(video), seconds });
    setPhase("recorded");
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    const videoType = pickType(["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]);
    const audioType = pickType(["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]);
    if (!videoType) {
      setMessage({ tone: "error", text: "Este navegador não grava vídeo. Use o celular pelo QR code." });
      return;
    }
    const video = new MediaRecorder(stream, { mimeType: videoType, videoBitsPerSecond: 1_200_000 });
    const audio = audioType ? new MediaRecorder(new MediaStream(stream.getAudioTracks()), { mimeType: audioType }) : null;
    const videoChunks: Blob[] = [];
    const audioChunks: Blob[] = [];
    video.addEventListener("dataavailable", (e) => {
      if (e.data.size) videoChunks.push(e.data);
    });
    audio?.addEventListener("dataavailable", (e) => {
      if (e.data.size) audioChunks.push(e.data);
    });
    recordersRef.current = { video, audio, videoChunks, audioChunks };
    frameRef.current = null;
    setMessage(null);
    setElapsed(0);
    startedRef.current = Date.now();
    video.start(1000);
    audio?.start(1000);
    setPhase("recording");

    // A foto do avatar: um quadro logo no começo, com a pessoa olhando para a câmera.
    setTimeout(async () => {
      if (recordersRef.current && videoRef.current) frameRef.current = await grabFrame(videoRef.current);
    }, 1500);
    const timer = setInterval(() => {
      const s = (Date.now() - startedRef.current) / 1000;
      setElapsed(s);
      if (!recordersRef.current) clearInterval(timer);
      else if (s >= maxSeconds) {
        clearInterval(timer);
        void finish();
      }
    }, 250);
  }

  async function send() {
    if (!recording) return;
    setPhase("sending");
    setMessage({ tone: "info", text: "Conferindo o seu vídeo…" });
    const form = new FormData();
    form.set("video", recording.video, `consentimento.${recording.video.type.includes("mp4") ? "mp4" : "webm"}`);
    if (recording.audio) {
      form.set("audio", recording.audio, `audio.${recording.audio.type.includes("mp4") ? "m4a" : "webm"}`);
    }
    form.set("frame", recording.frame, "foto.jpg");
    let body: ConsentResponse;
    try {
      const res = await fetch(`/api/consent/${encodeURIComponent(token)}`, { method: "POST", body: form });
      body = (await res.json()) as ConsentResponse;
    } catch {
      body = { error: "A conexão caiu no envio. Tente de novo." };
    }

    if ("error" in body) {
      setPhase("recorded");
      setMessage({ tone: "error", text: body.error });
      return;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setPhase("done");
    if (body.status === "rejected") {
      setRetryPath(body.retryPath);
      setMessage({ tone: "error", text: `${body.reason} Abrimos um link novo, com outro código.` });
    } else if (body.status === "review") {
      setMessage({ tone: "info", text: "Recebemos o seu vídeo. Vamos conferir e avisar no painel." });
      setTimeout(() => router.push(body.next), 2500);
    } else {
      setMessage({
        tone: "ok",
        text: body.notice ?? "Consentimento registrado. O seu avatar já está na vitrine.",
      });
      setTimeout(() => router.push(body.next), 2000);
    }
  }

  const tooShort = recording ? recording.seconds < minSeconds : false;
  const tone = { error: "text-red-700", ok: "text-emerald-700", info: "text-stone-600" };

  return (
    <div className="grid gap-4">
      <ol className="grid gap-3">
        <li className="grid gap-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">1. Leia a autorização</span>
          <blockquote className="rounded-2xl bg-stone-50 p-4 text-lg leading-relaxed ring-1 ring-black/5">
            “{statement}”
          </blockquote>
        </li>
        <li className="grid gap-1">
          <span className="text-xs font-semibold uppercase tracking-wide text-stone-500">
            2. Continue falando, do seu jeito
          </span>
          <blockquote className="rounded-2xl bg-stone-50 p-4 leading-relaxed text-stone-700 ring-1 ring-black/5">
            {talk}
          </blockquote>
        </li>
      </ol>

      {(phase === "camera" || phase === "recording") && (
        <div className="relative overflow-hidden rounded-2xl bg-black">
          {/* Espelhado na tela, como um espelho; o arquivo gravado não é. */}
          <video ref={videoRef} muted playsInline className="aspect-video w-full -scale-x-100 object-cover" />
          {phase === "recording" && (
            <span className="absolute left-3 top-3 rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white">
              ● {Math.floor(elapsed)} s / {maxSeconds} s
            </span>
          )}
        </div>
      )}

      {phase === "recorded" && recording && (
        <video src={recording.url} controls playsInline className="aspect-video w-full rounded-2xl bg-black" />
      )}

      <div className="flex flex-wrap items-center gap-3">
        {phase === "idle" && (
          <button onClick={openCamera} className="rounded-full bg-brand px-6 py-3 font-semibold text-white">
            Abrir a câmera
          </button>
        )}
        {phase === "camera" && (
          <button onClick={startRecording} className="rounded-full bg-red-600 px-6 py-3 font-semibold text-white">
            Começar a gravar
          </button>
        )}
        {phase === "recording" && (
          <button onClick={() => void finish()} className="rounded-full bg-ink px-6 py-3 font-semibold text-white">
            Parar
          </button>
        )}
        {phase === "recorded" && (
          <>
            <button
              onClick={send}
              disabled={tooShort}
              className="rounded-full bg-brand px-6 py-3 font-semibold text-white disabled:opacity-50"
            >
              Enviar
            </button>
            <button
              onClick={() => {
                setRecording(null);
                setPhase("camera");
                requestAnimationFrame(() => {
                  if (videoRef.current && streamRef.current) {
                    videoRef.current.srcObject = streamRef.current;
                    void videoRef.current.play();
                  }
                });
              }}
              className="rounded-full bg-white px-5 py-3 font-medium ring-1 ring-black/10"
            >
              Gravar de novo
            </button>
            {tooShort && (
              <span className="text-sm text-red-700">
                Curto demais: leia a autorização e o texto, pelo menos {minSeconds} segundos.
              </span>
            )}
          </>
        )}
        {phase === "sending" && <span className="text-sm text-stone-500">Enviando…</span>}
        {phase === "done" && retryPath && (
          <button
            onClick={() => window.location.assign(retryPath)}
            className="rounded-full bg-brand px-6 py-3 font-semibold text-white"
          >
            Gravar de novo
          </button>
        )}
      </div>

      {message && <p className={`text-sm ${tone[message.tone]}`}>{message.text}</p>}
      <p className="text-xs text-stone-400">
        O vídeo fica guardado como prova do seu consentimento e vai para a HeyGen fazer o seu avatar dos vídeos. Se
        você revogar a licença, apagamos o vídeo, o avatar e a voz.
      </p>
    </div>
  );
}
