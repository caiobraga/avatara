"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { buttonClass, eyebrowClass } from "@/components/kit";
import { lightProblem, meanLuminance, PORTRAIT_SIZE, sharpestIndex, sharpness, squareCrop } from "@/lib/portrait-photo";

/**
 * Grava o vídeo do avatar no navegador (câmera frontal + microfone): primeiro a
 * frase de consentimento, depois uma fala livre. Manda três partes: o vídeo
 * (prova do consentimento), o áudio sozinho (para
 * a transcrição) e a foto do avatar: nos primeiros segundos, com a pessoa
 * olhando para a câmera e de boca fechada, o quadro mais nítido de uma rajada,
 * recortado em quadrado de 1152 px (lib/portrait-photo.ts). Ao tocar em "Parar", a
 * gravação segue mais alguns segundos para a foto do corpo: a pessoa dá um passo
 * para trás, com as mãos à mostra, e o quadro mais nítido vai junto (o vídeo de
 * corpo inteiro com o produto na mão parte dela, lib/full-body.ts). Nada sai do
 * aparelho antes de a pessoa rever e tocar em "Enviar".
 */

type Phase = "idle" | "camera" | "recording" | "recorded" | "sending" | "done";

interface Recording {
  video: Blob;
  audio: Blob | null;
  frame: Blob;
  /** A foto do corpo (do quadril para cima), ou null se a gravação acabou antes. */
  body: Blob | null;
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

/** Tamanho dos quadros só para medir nitidez e luz (rápido e igual entre quadros). */
const PROBE_SIZE = 256;
/** A rajada da foto: quadros a cada FOTO_STEP_MS entre FOTO_START_MS e FOTO_END_MS do começo. */
const FOTO_START_MS = 600;
const FOTO_END_MS = 2200;
const FOTO_STEP_MS = 200;
/** Até aqui, a tela pede a foto; depois, pede para ler. */
const FOTO_PROMPT_MS = 2500;
/** A foto do corpo: depois de "Parar", tempo para dar o passo para trás e a rajada. */
const BODY_COUNTDOWN_S = 4;
const BODY_BURST_MS = 1500;
const BODY_STEP_MS = 250;
/** O quadro do corpo vai inteiro (sem recorte), no máximo neste lado maior. */
const BODY_MAX_SIDE = 1920;

/** O quadrado do centro do quadro, desenhado num canvas size×size. */
function drawSquare(source: CanvasImageSource, w: number, h: number, size: number): HTMLCanvasElement {
  const { x, y, size: side } = squareCrop(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (ctx) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, x, y, side, side, 0, 0, size, size);
  }
  return canvas;
}

function probe(source: CanvasImageSource, w: number, h: number): ImageData | null {
  return drawSquare(source, w, h, PROBE_SIZE).getContext("2d")?.getImageData(0, 0, PROBE_SIZE, PROBE_SIZE) ?? null;
}

/** Um quadro inteiro da câmera, guardado para escolher o melhor depois. */
interface Shot {
  bitmap: ImageBitmap;
  score: number;
}

async function takeShot(video: HTMLVideoElement): Promise<Shot | null> {
  if (!video.videoWidth) return null;
  const bitmap = await createImageBitmap(video);
  const pixels = probe(bitmap, bitmap.width, bitmap.height);
  return { bitmap, score: pixels ? sharpness(pixels) : 0 };
}

/** Teto da foto (a Anam aceita até 4,5 MB). */
const PORTRAIT_MAX_BYTES = 4_400_000;

/**
 * A foto do avatar: o quadrado do centro, em PORTRAIT_SIZE, como a Anam pede.
 * Em PNG (sem EXIF, opaco), para o modo "preserve" usar os pixels como estão;
 * se o PNG passar do teto, vai em JPEG e a Anam ajusta a foto.
 */
async function portraitBlob(shot: Shot): Promise<Blob | null> {
  const canvas = drawSquare(shot.bitmap, shot.bitmap.width, shot.bitmap.height, PORTRAIT_SIZE);
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (png && png.size <= PORTRAIT_MAX_BYTES) return png;
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
}

/** A foto do corpo: o quadro inteiro da câmera, em JPEG, até BODY_MAX_SIDE. */
function bodyBlob(shot: Shot): Promise<Blob | null> {
  const { width: w, height: h } = shot.bitmap;
  const scale = Math.min(1, BODY_MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(shot.bitmap, 0, 0, canvas.width, canvas.height);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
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
  /** O quadro mais nítido da rajada até agora. */
  const bestShot = useRef<Shot | null>(null);
  const [photoPrompt, setPhotoPrompt] = useState(false);
  /** A contagem da foto do corpo (segundos que faltam), ou null fora dela. */
  const [bodyCountdown, setBodyCountdown] = useState<number | null>(null);
  const bodyRef = useRef<Blob | null>(null);
  const bodyBusy = useRef(false);
  const [light, setLight] = useState<string | null>(null);
  const startedRef = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [message, setMessage] = useState<{ tone: "error" | "ok" | "info"; text: string } | null>(null);
  const [retryPath, setRetryPath] = useState<string | null>(null);

  // Desliga a câmera ao sair da página.
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []);

  // Com a câmera aberta, confere a luz a cada segundo (a foto escura sai granulada).
  useEffect(() => {
    if (phase !== "camera") return;
    const t = setInterval(() => {
      const v = videoRef.current;
      if (!v?.videoWidth) return;
      const pixels = probe(v, v.videoWidth, v.videoHeight);
      setLight(pixels ? lightProblem(meanLuminance(pixels)) : null);
    }, 1000);
    return () => clearInterval(t);
  }, [phase]);
  useEffect(() => () => (recording ? URL.revokeObjectURL(recording.url) : undefined), [recording]);

  async function openCamera() {
    setMessage(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        // A foto do avatar sai de um quadrado do centro: quanto mais pixels, melhor (a Anam pede 1152).
        video: { facingMode: "user", width: { ideal: 1920 }, height: { ideal: 1080 } },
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

  /**
   * "Parar": a gravação segue mais uns segundos para a foto do corpo, e então
   * termina. O vídeo de consentimento mostra a mesma pessoa da foto do corpo.
   */
  async function stopWithBody() {
    if (!recordersRef.current || bodyBusy.current) return;
    bodyBusy.current = true;
    const started = startedRef.current;
    for (let s = BODY_COUNTDOWN_S; s > 0; s--) {
      setBodyCountdown(s);
      await new Promise((r) => setTimeout(r, 1000));
      if (!recordersRef.current || startedRef.current !== started) return;
    }
    setBodyCountdown(0);
    let best: Shot | null = null;
    for (let at = 0; at <= BODY_BURST_MS; at += BODY_STEP_MS) {
      if (!recordersRef.current || startedRef.current !== started || !videoRef.current) break;
      const shot = await takeShot(videoRef.current);
      if (shot && (!best || sharpestIndex([best.score, shot.score]) === 1)) {
        best?.bitmap.close();
        best = shot;
      } else shot?.bitmap.close();
      await new Promise((r) => setTimeout(r, BODY_STEP_MS));
    }
    if (best) {
      bodyRef.current = await bodyBlob(best);
      best.bitmap.close();
    }
    setBodyCountdown(null);
    if (startedRef.current === started) await finish();
  }

  async function finish() {
    const recs = recordersRef.current;
    if (!recs) return;
    recordersRef.current = null;
    bodyBusy.current = false;
    setBodyCountdown(null);
    const seconds = (Date.now() - startedRef.current) / 1000;
    const { videoChunks, audioChunks } = recs;
    if (!frameRef.current) {
      // Gravação curta demais para a rajada: o melhor que houver, ou um quadro de agora.
      const shot = bestShot.current ?? (videoRef.current ? await takeShot(videoRef.current) : null);
      frameRef.current = shot ? await portraitBlob(shot) : null;
    }
    bestShot.current?.bitmap.close();
    bestShot.current = null;
    setPhotoPrompt(false);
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
    setRecording({ video, audio, frame, body: bodyRef.current, url: URL.createObjectURL(video), seconds });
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
    bodyRef.current = null;
    bodyBusy.current = false;
    setMessage(null);
    setElapsed(0);
    startedRef.current = Date.now();
    video.start(1000);
    audio?.start(1000);
    setPhase("recording");

    // A foto do avatar: uma rajada nos primeiros segundos, antes de a pessoa
    // começar a falar; fica o quadro mais nítido.
    bestShot.current?.bitmap.close();
    bestShot.current = null;
    setPhotoPrompt(true);
    const started = startedRef.current;
    const burst = async () => {
      for (let at = FOTO_START_MS; at <= FOTO_END_MS; at += FOTO_STEP_MS) {
        await new Promise((r) => setTimeout(r, Math.max(0, started + at - Date.now())));
        if (!recordersRef.current || startedRef.current !== started || !videoRef.current) return;
        const shot = await takeShot(videoRef.current);
        if (!shot) continue;
        const best = bestShot.current;
        if (!best || sharpestIndex([best.score, shot.score]) === 1) {
          best?.bitmap.close();
          bestShot.current = shot;
        } else shot.bitmap.close();
      }
      if (recordersRef.current && startedRef.current === started && bestShot.current) {
        frameRef.current = await portraitBlob(bestShot.current);
      }
    };
    void burst();
    setTimeout(() => {
      if (startedRef.current === started) setPhotoPrompt(false);
    }, FOTO_PROMPT_MS);
    const timer = setInterval(() => {
      const s = (Date.now() - startedRef.current) / 1000;
      setElapsed(s);
      if (!recordersRef.current) clearInterval(timer);
      else if (s >= maxSeconds) {
        clearInterval(timer);
        void finish();
      } else if (s >= maxSeconds - BODY_COUNTDOWN_S - BODY_BURST_MS / 1000 - 1 && !bodyBusy.current) {
        // Perto do teto: a foto do corpo começa sozinha, para caber no vídeo.
        void stopWithBody();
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
    form.set("frame", recording.frame, recording.frame.type === "image/png" ? "foto.png" : "foto.jpg");
    if (recording.body) form.set("body", recording.body, "corpo.jpg");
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
  const tone = {
    error: "bg-red-50 text-red-900 ring-red-200",
    ok: "bg-emerald-50 text-emerald-900 ring-emerald-200",
    info: "bg-sky-50 text-sky-900 ring-sky-200",
  };

  return (
    <div className="grid gap-4">
      <ol className="grid gap-3">
        <li className="grid gap-1">
          <span className={eyebrowClass}>1. Leia a autorização</span>
          <blockquote className="rounded-3xl bg-white p-4 text-lg font-medium leading-relaxed text-ink ring-1 ring-black/10 sm:p-5">
            “{statement}”
          </blockquote>
        </li>
        <li className="grid gap-1">
          <span className={eyebrowClass}>2. Continue falando, do seu jeito</span>
          <blockquote className="rounded-3xl bg-stone-50 p-4 leading-relaxed text-stone-700 ring-1 ring-black/5 sm:p-5">
            {talk}
          </blockquote>
        </li>
      </ol>

      {(phase === "camera" || phase === "recording") && (
        <div className="relative overflow-hidden rounded-3xl bg-black">
          {/* Espelhado na tela, como um espelho; o arquivo gravado não é. */}
          {/* Quadrada: é exatamente o recorte que vira a foto do avatar. */}
          <video
            ref={videoRef}
            muted
            playsInline
            className="mx-auto aspect-square w-full max-w-md -scale-x-100 object-cover"
          />
          {/* Moldura: o rosto dentro do oval, com folga para os ombros. */}
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="aspect-[3/4] h-[58%] -translate-y-[8%] rounded-[50%] border-2 border-dashed border-white/70" />
          </div>
          {phase === "camera" && (
            <p className="absolute inset-x-3 bottom-3 rounded-xl bg-black/55 px-3 py-2 text-center text-sm text-white backdrop-blur">
              {light ?? "Rosto dentro do oval, ombros à mostra, fundo liso. Ao gravar, olhe para a câmera de boca fechada por 2 segundos."}
            </p>
          )}
          {phase === "recording" && (
            <p className="absolute inset-x-3 bottom-3 rounded-xl bg-black/55 px-3 py-2 text-center text-sm font-medium text-white backdrop-blur">
              {bodyCountdown !== null
                ? bodyCountdown > 0
                  ? `Dê um passo para trás: do quadril para cima, mãos à mostra… ${bodyCountdown}`
                  : "📸 Foto do corpo: fique parado, olhando para a câmera…"
                : photoPrompt
                  ? "📸 Foto: olhe para a câmera, boca fechada…"
                  : "Agora leia a autorização em voz alta."}
            </p>
          )}
          {phase === "recording" && (
            <span className="absolute left-3 top-3 rounded-full bg-red-600 px-3 py-1 text-xs font-semibold text-white">
              ● {Math.floor(elapsed)} s / {maxSeconds} s
            </span>
          )}
        </div>
      )}

      {phase === "recorded" && recording && (
        <video src={recording.url} controls playsInline className="aspect-video w-full rounded-3xl bg-black" />
      )}

      <div className="flex flex-wrap items-center gap-3">
        {phase === "idle" && (
          <button onClick={openCamera} className={buttonClass("brand", "lg")}>
            Abrir a câmera
          </button>
        )}
        {phase === "camera" && (
          <button onClick={startRecording} className={buttonClass("primary", "lg")}>
            <span aria-hidden className="size-2.5 rounded-full bg-red-500" />
            Começar a gravar
          </button>
        )}
        {phase === "recording" && (
          <button
            onClick={() => void stopWithBody()}
            disabled={bodyCountdown !== null}
            className={buttonClass("primary", "lg")}
          >
            {bodyCountdown !== null ? "Tirando a foto do corpo…" : "Parar"}
          </button>
        )}
        {phase === "recorded" && (
          <>
            <button
              onClick={send}
              disabled={tooShort}
              className={buttonClass("brand", "lg")}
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
              className={buttonClass("secondary", "lg")}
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
        {phase === "sending" && (
          <span role="status" className="text-sm text-muted">
            Enviando…
          </span>
        )}
        {phase === "done" && retryPath && (
          <button
            onClick={() => window.location.assign(retryPath)}
            className={buttonClass("brand", "lg")}
          >
            Gravar de novo
          </button>
        )}
      </div>

      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={`rounded-2xl px-4 py-3 text-sm ring-1 ${tone[message.tone]}`}>
          {message.text}
        </p>
      )}
      <p className="text-xs leading-relaxed text-muted">
        O vídeo fica guardado como prova do seu consentimento. A foto dos primeiros segundos vira o rosto do seu avatar, e a
        do corpo, no fim, é a base dos vídeos de corpo inteiro com o produto na mão. Se você revogar a licença, apagamos o
        vídeo, as fotos e o avatar.
      </p>
    </div>
  );
}
