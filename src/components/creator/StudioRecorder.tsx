"use client";

/**
 * O Estúdio (/criador/estudio), modo "Eu na câmera": monta a cena, mostra a
 * prévia ao vivo e grava com a voz do criador, sem IA e sem cobrança.
 * - Cena: só a câmera (em pé, 9:16), a tela com a câmera no canto, ou só a tela.
 * - Antes de gravar: a câmera e o microfone (com o medidor de volume), o canto,
 *   o tamanho e o formato da câmera, e espelhar ou não.
 * - Gravando: contagem de 3 s, pausar e continuar, o tempo até o teto de 5 min.
 * - Depois: assistir, dar um nome e salvar (abre a página do vídeo, com o
 *   editor e "Com o meu avatar"), baixar sem salvar, ou gravar de novo.
 * Tudo é desenhado num canvas; o relógio do desenho é o do áudio (um
 * ScriptProcessor), que continua batendo com a aba em segundo plano, quando o
 * navegador segura o requestAnimationFrame e os timers. As contas da cena
 * moram em lib/scene.ts.
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { buttonClass, fileInputClass, hintClass, inputClass, labelCapsClass, labelClass, selectClass } from "@/components/kit";
import type { RecordingLayout } from "@/db/schema";
import {
  bubbleBox,
  CAMERA_FRAME,
  clock,
  COUNTDOWN_SECONDS,
  coverCrop,
  DEFAULT_BUBBLE,
  micLevel,
  sceneLayout,
  screenFrame,
  STUDIO_MAX_SECONDS,
  type Box,
  type Bubble,
  type BubbleShape,
  type BubbleSize,
  type Corner,
  type Scene,
} from "@/lib/scene";

const MAX_BYTES = 95 * 1024 * 1024;
const UPLOAD_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

type Phase = "idle" | "starting" | "ready" | "countdown" | "recording" | "paused" | "review" | "saving";

interface Take {
  file: File;
  url: string;
  seconds: number | null;
  layout: RecordingLayout;
}

interface Device {
  id: string;
  label: string;
}

const SCENE_CHOICES: { id: Scene; title: string; text: string }[] = [
  { id: "camera", title: "Só a câmera", text: "Você em pé, como no celular." },
  { id: "screen_camera", title: "Tela e câmera", text: "Mostre a tela, com você no canto." },
  { id: "screen", title: "Só a tela", text: "A tela com a sua voz." },
];

const CORNER_LABELS: Record<Corner, string> = { tl: "Em cima, à esquerda", tr: "Em cima, à direita", bl: "Embaixo, à esquerda", br: "Embaixo, à direita" };

function recorderType(): { mime: string; base: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  const options = [
    { mime: "video/mp4;codecs=avc1,mp4a.40.2", base: "video/mp4", ext: "mp4" },
    { mime: "video/mp4", base: "video/mp4", ext: "mp4" },
    { mime: "video/webm;codecs=vp9,opus", base: "video/webm", ext: "webm" },
    { mime: "video/webm", base: "video/webm", ext: "webm" },
  ];
  return options.find((o) => MediaRecorder.isTypeSupported(o.mime)) ?? null;
}

/** Manda o vídeo para /api/recordings e devolve o id da gravação. */
function upload(url: string, file: Blob, onProgress: (p: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let body: { id?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 200 && body.id) resolve(body.id);
      else reject(new Error(body.error ?? "O envio não deu certo. Tente de novo."));
    };
    xhr.onerror = () => reject(new Error("A conexão caiu no envio. Tente de novo."));
    xhr.send(file);
  });
}

/** Desenha `video` cobrindo a caixa, espelhado ou não. */
function drawCover(g: CanvasRenderingContext2D, video: HTMLVideoElement, box: Box, mirror: boolean) {
  const crop = coverCrop(video.videoWidth, video.videoHeight, box.w, box.h);
  if (crop.w <= 0 || crop.h <= 0) return;
  g.save();
  if (mirror) {
    g.translate(box.x + box.w, box.y);
    g.scale(-1, 1);
    g.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, box.w, box.h);
  } else {
    g.drawImage(video, crop.x, crop.y, crop.w, crop.h, box.x, box.y, box.w, box.h);
  }
  g.restore();
}

function bubblePath(g: CanvasRenderingContext2D, box: Box, shape: BubbleShape) {
  g.beginPath();
  if (shape === "circle") g.arc(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, 0, Math.PI * 2);
  else g.roundRect(box.x, box.y, box.w, box.h, box.w * 0.08);
}

export function StudioRecorder({ creatorId }: { creatorId: string }) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const meterRef = useRef<HTMLSpanElement>(null);
  const camVideo = useRef<HTMLVideoElement | null>(null);
  const screenVideo = useRef<HTMLVideoElement | null>(null);
  const camStream = useRef<MediaStream | null>(null);
  const screenStream = useRef<MediaStream | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const micSource = useRef<MediaStreamAudioSourceNode | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const boxRef = useRef<Box | null>(null);
  const timers = useRef<number[]>([]);
  // A cena que o desenho lê a cada quadro (o estado do React chega atrasado no relógio do áudio).
  const live = useRef({ scene: "screen_camera" as Scene, bubble: DEFAULT_BUBBLE, mirror: true });
  const clockState = useRef({ startedAt: 0, pausedAt: 0, pausedTotal: 0 });

  const [phase, setPhase] = useState<Phase>("idle");
  const [scene, setScene] = useState<Scene>("screen_camera");
  const [bubble, setBubble] = useState<Bubble>(DEFAULT_BUBBLE);
  const [mirror, setMirror] = useState(true);
  const [cameras, setCameras] = useState<Device[]>([]);
  const [mics, setMics] = useState<Device[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [micId, setMicId] = useState("");
  const [count, setCount] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [take, setTake] = useState<Take | null>(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [canScreen, setCanScreen] = useState(true);
  const [frame, setFrame] = useState<{ width: number; height: number } | null>(null);

  const withCamera = scene !== "screen";
  const withScreen = scene !== "camera";
  const locked = phase === "countdown" || phase === "recording" || phase === "paused" || phase === "saving";
  const previewing = phase === "ready" || phase === "countdown" || phase === "recording" || phase === "paused";

  useEffect(() => {
    // Só depois de montar: no servidor não existe navigator.
    const screenOk = Boolean(navigator.mediaDevices?.getDisplayMedia);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lê o navegador uma vez
    setCanScreen(screenOk);
    // Sem gravar a tela (a maioria dos celulares), a cena começa só com a câmera.
    if (!screenOk) setScene("camera");
    return () => stopEverything();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só na saída da página
  }, []);

  useEffect(() => {
    live.current = { scene, bubble, mirror };
  }, [scene, bubble, mirror]);

  useEffect(() => () => {
    if (take) URL.revokeObjectURL(take.url);
  }, [take]);

  function clearTimers() {
    timers.current.splice(0).forEach((t) => window.clearInterval(t));
  }

  function stopStreams() {
    for (const s of [camStream.current, screenStream.current]) s?.getTracks().forEach((t) => t.stop());
    camStream.current = null;
    screenStream.current = null;
    micSource.current?.disconnect();
    micSource.current = null;
    if (audioCtx.current) void audioCtx.current.close();
    audioCtx.current = null;
    analyser.current = null;
  }

  function stopEverything() {
    clearTimers();
    if (recorder.current && recorder.current.state !== "inactive") {
      recorder.current.onstop = null;
      recorder.current.stop();
    }
    recorder.current = null;
    stopStreams();
  }

  async function playInto(ref: RefObject<HTMLVideoElement | null>, stream: MediaStream) {
    const v = ref.current ?? document.createElement("video");
    ref.current = v;
    v.muted = true;
    v.playsInline = true;
    v.srcObject = stream;
    await v.play().catch(() => {});
  }

  /** A câmera (se a cena tem câmera) e o microfone, nos aparelhos escolhidos. */
  async function openCamera(nextCamera = cameraId, nextMic = micId, sceneNow = scene) {
    camStream.current?.getTracks().forEach((t) => t.stop());
    const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, ...(nextMic ? { deviceId: { exact: nextMic } } : {}) };
    const video: MediaTrackConstraints | false =
      sceneNow === "screen"
        ? false
        : { width: { ideal: 1280 }, height: { ideal: 720 }, ...(nextCamera ? { deviceId: { exact: nextCamera } } : { facingMode: "user" }) };
    const stream = await navigator.mediaDevices.getUserMedia({ video, audio });
    camStream.current = stream;
    if (video) await playInto(camVideo, stream);
    // O medidor do microfone.
    const ctx = audioCtx.current;
    if (ctx) {
      micSource.current?.disconnect();
      micSource.current = ctx.createMediaStreamSource(stream);
      const a = analyser.current ?? ctx.createAnalyser();
      a.fftSize = 1024;
      micSource.current.connect(a);
      analyser.current = a;
    }
    const all = await navigator.mediaDevices.enumerateDevices();
    const named = (kind: MediaDeviceKind, fallback: string) =>
      all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${fallback} ${i + 1}` }));
    setCameras(named("videoinput", "Câmera"));
    setMics(named("audioinput", "Microfone"));
    setCameraId(stream.getVideoTracks()[0]?.getSettings().deviceId ?? "");
    setMicId(stream.getAudioTracks()[0]?.getSettings().deviceId ?? "");
  }

  /** O relógio do desenho e do medidor, que segue com a aba escondida. */
  async function startClock() {
    const ctx = new AudioContext();
    audioCtx.current = ctx;
    const tick = ctx.createScriptProcessor(1024, 1, 1);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    const samples = new Float32Array(1024);
    let n = 0;
    tick.onaudioprocess = () => {
      draw();
      // O medidor a cada ~4 batidas (uns 12 por segundo), direto no DOM.
      if (++n % 4 === 0 && analyser.current && meterRef.current) {
        analyser.current.getFloatTimeDomainData(samples);
        meterRef.current.style.width = `${Math.round(micLevel(samples) * 100)}%`;
      }
    };
    tick.connect(mute);
    mute.connect(ctx.destination);
    await ctx.resume();
  }

  function draw() {
    const c = canvasRef.current;
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    const { scene: s, bubble: b, mirror: m } = live.current;
    const cam = camVideo.current;
    const scr = screenVideo.current;
    if (s === "camera") {
      if (c.width !== CAMERA_FRAME.width || c.height !== CAMERA_FRAME.height) {
        c.width = CAMERA_FRAME.width;
        c.height = CAMERA_FRAME.height;
      }
      g.fillStyle = "#0b0b12";
      g.fillRect(0, 0, c.width, c.height);
      if (cam?.videoWidth) drawCover(g, cam, { x: 0, y: 0, w: c.width, h: c.height }, m);
      boxRef.current = null;
      return;
    }
    if (!scr?.videoWidth) return;
    const f = screenFrame(scr.videoWidth, scr.videoHeight);
    if (c.width !== f.width || c.height !== f.height) {
      c.width = f.width;
      c.height = f.height;
    }
    g.drawImage(scr, 0, 0, c.width, c.height);
    if (s === "screen" || !cam?.videoWidth) {
      boxRef.current = null;
      return;
    }
    const box = bubbleBox(c.width, c.height, cam.videoWidth, cam.videoHeight, b);
    boxRef.current = box;
    g.save();
    bubblePath(g, box, b.shape);
    g.clip();
    drawCover(g, cam, box, m);
    g.restore();
    g.lineWidth = Math.max(2, box.w * 0.012);
    g.strokeStyle = "#fff";
    bubblePath(g, box, b.shape);
    g.stroke();
  }

  /** Liga a prévia: a tela (se a cena pede) primeiro, porque o navegador só abre o seletor com o toque ainda "fresco". */
  async function startPreview() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || !recorderType()) {
      setError("Este navegador não grava vídeo. Use o Chrome, o Edge ou o Safari atualizado, ou mande um arquivo.");
      return;
    }
    setPhase("starting");
    try {
      if (withScreen) {
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
        screenStream.current = screen;
        await playInto(screenVideo, screen);
        // Parar de compartilhar pelo botão do navegador: encerra a gravação, ou volta ao começo.
        screen.getVideoTracks()[0]?.addEventListener("ended", () => {
          if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
          else {
            stopEverything();
            setPhase("idle");
            setError("A tela parou de ser compartilhada. Escolha a tela de novo para continuar.");
          }
        });
      }
      await startClock();
      await openCamera(cameraId, micId, scene);
      setPhase("ready");
      draw();
      const c = canvasRef.current;
      if (c) setFrame({ width: c.width, height: c.height });
    } catch (err) {
      stopEverything();
      setPhase("idle");
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      const missing = err instanceof DOMException && (err.name === "NotFoundError" || err.name === "OverconstrainedError");
      setError(
        denied
          ? "O navegador não deixou usar a câmera, o microfone ou a tela. Libere nas permissões do site e tente de novo."
          : missing
            ? "Não achamos a câmera ou o microfone. Confira se estão ligados."
            : "Não deu para ligar a prévia. Confira a câmera e o microfone.",
      );
    }
  }

  async function changeDevice(kind: "camera" | "mic", id: string) {
    setError(null);
    try {
      await openCamera(kind === "camera" ? id : cameraId, kind === "mic" ? id : micId);
    } catch {
      setError("Não deu para trocar o aparelho. Escolha outro.");
    }
  }

  function changeScene(next: Scene) {
    if (next === scene) return;
    // Trocar de cena muda os aparelhos: a prévia recomeça.
    stopEverything();
    setScene(next);
    setFrame(null);
    setPhase("idle");
  }

  function countdown() {
    setError(null);
    setCount(COUNTDOWN_SECONDS);
    setPhase("countdown");
    let left = COUNTDOWN_SECONDS;
    const t = window.setInterval(() => {
      left -= 1;
      if (left > 0) return setCount(left);
      window.clearInterval(t);
      timers.current = timers.current.filter((x) => x !== t);
      record();
    }, 1000);
    timers.current.push(t);
  }

  function cancelCountdown() {
    clearTimers();
    setPhase("ready");
  }

  function elapsed(): number {
    const st = clockState.current;
    const end = st.pausedAt || Date.now();
    return (end - st.startedAt - st.pausedTotal) / 1000;
  }

  function record() {
    const type = recorderType();
    const c = canvasRef.current;
    const audio = camStream.current?.getAudioTracks() ?? [];
    if (!type || !c) return setPhase("ready");
    const stream = new MediaStream([...c.captureStream(30).getVideoTracks(), ...audio]);
    const parts: Blob[] = [];
    const rec = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: 2_000_000 });
    recorder.current = rec;
    const frameNow = { width: c.width, height: c.height };
    const sceneNow = live.current.scene;
    clockState.current = { startedAt: Date.now(), pausedAt: 0, pausedTotal: 0 };
    const t = window.setInterval(() => {
      const s = elapsed();
      setSeconds(s);
      if (s >= STUDIO_MAX_SECONDS && rec.state === "recording") rec.stop();
    }, 250);
    timers.current.push(t);
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = () => {
      const took = Math.min(elapsed(), STUDIO_MAX_SECONDS);
      const layout = sceneLayout(sceneNow, boxRef.current, frameNow.width, frameNow.height);
      stopEverything();
      const file = new File(parts, `gravacao.${type.ext}`, { type: type.base });
      if (took < 2 || file.size === 0) {
        setPhase("idle");
        setError("A gravação ficou curta demais. Grave de novo.");
        return;
      }
      setTake({ file, url: URL.createObjectURL(file), seconds: took, layout });
      setPhase("review");
    };
    rec.start(1000);
    setSeconds(0);
    setPhase("recording");
  }

  function pause() {
    const rec = recorder.current;
    if (!rec || rec.state !== "recording") return;
    rec.pause();
    clockState.current.pausedAt = Date.now();
    setPhase("paused");
  }

  function resume() {
    const rec = recorder.current;
    if (!rec || rec.state !== "paused") return;
    const st = clockState.current;
    st.pausedTotal += Date.now() - st.pausedAt;
    st.pausedAt = 0;
    rec.resume();
    setPhase("recording");
  }

  function stop() {
    const rec = recorder.current;
    if (!rec || rec.state === "inactive") return;
    if (rec.state === "paused") {
      const st = clockState.current;
      st.pausedTotal += Date.now() - st.pausedAt;
      st.pausedAt = Date.now();
    }
    rec.stop();
  }

  function pickFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!UPLOAD_TYPES.includes(file.type)) return setError("Mande o vídeo em MP4, WebM ou MOV.");
    if (file.size > MAX_BYTES) return setError("O vídeo passa de 95 MB. Mande um mais curto.");
    stopEverything();
    setTake({ file, url: URL.createObjectURL(file), seconds: null, layout: { kind: "upload" } });
    setPhase("review");
  }

  async function save() {
    if (!take) return;
    if (take.file.size > MAX_BYTES) return setError("O vídeo passa de 95 MB. Grave um mais curto.");
    setError(null);
    setProgress(0);
    setPhase("saving");
    const q = new URLSearchParams({ creatorId, title, layout: JSON.stringify(take.layout) });
    if (take.seconds) q.set("seconds", String(Math.round(take.seconds)));
    try {
      const id = await upload(`/api/recordings?${q}`, take.file, setProgress);
      router.push(`/criador/videos/${id}`);
    } catch (err) {
      setPhase("review");
      setError(err instanceof Error ? err.message : "O envio não deu certo.");
    }
  }

  function again() {
    setTake(null);
    setTitle("");
    setSeconds(0);
    setPhase("idle");
  }

  const setB = (patch: Partial<Bubble>) => setBubble((b) => ({ ...b, ...patch }));
  const ratio = frame ? `${frame.width} / ${frame.height}` : scene === "camera" ? "9 / 16" : "16 / 9";
  const left = STUDIO_MAX_SECONDS - seconds;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
      {/* O palco: a prévia ao vivo, a contagem e o tempo, ou o vídeo gravado, com os botões de gravar logo embaixo. */}
      <div className="grid gap-3">
        <div
          className={`relative mx-auto w-full overflow-hidden rounded-[28px] bg-ink shadow-[0_24px_60px_-30px_rgba(46,52,120,0.55)] ring-1 ring-black/10 ${
            scene === "camera" ? "max-w-sm" : ""
          }`}
          style={{ aspectRatio: phase === "review" || phase === "saving" ? undefined : ratio }}
        >
          {take && (phase === "review" || phase === "saving") ? (
            <video src={take.url} controls playsInline className="max-h-[70vh] w-full bg-black object-contain" />
          ) : (
            <>
              <canvas
                ref={canvasRef}
                aria-label="Prévia da gravação"
                className={`size-full object-contain ${previewing ? "" : "invisible"}`}
              />
              {!previewing && (
                <div className="absolute inset-0 grid place-items-center p-6 text-center text-white/80">
                  <div className="grid max-w-xs justify-items-center gap-3">
                    <span aria-hidden className="grid size-14 place-items-center rounded-full bg-white/10">
                      <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="6" width="13" height="12" rx="2.5" />
                        <path d="M16 10.5l5-3v9l-5-3z" />
                      </svg>
                    </span>
                    <p className="text-sm">
                      {phase === "starting"
                        ? withScreen
                          ? "Escolha a tela, a janela ou a aba no aviso do navegador."
                          : "Permita a câmera e o microfone no aviso do navegador."
                        : "A prévia aparece aqui. Escolha a cena e ligue a prévia."}
                    </p>
                  </div>
                </div>
              )}
              {phase === "countdown" && (
                <div className="absolute inset-0 grid place-items-center bg-black/40" aria-live="assertive">
                  <span className="text-8xl font-black tabular-nums text-white drop-shadow">{count}</span>
                </div>
              )}
              {(phase === "recording" || phase === "paused") && (
                <>
                  <span
                    role="status"
                    className="absolute left-3 top-3 inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-sm font-semibold text-white backdrop-blur"
                  >
                    <span aria-hidden className={`size-2.5 rounded-full ${phase === "paused" ? "bg-amber-400" : "animate-pulse bg-rose-500"}`} />
                    {phase === "paused" ? "Pausado" : "Gravando"} {clock(seconds)}
                  </span>
                  <span aria-hidden className="absolute inset-x-0 bottom-0 h-1.5 bg-white/20">
                    <span className="block h-full bg-rose-500 transition-[width]" style={{ width: `${(seconds / STUDIO_MAX_SECONDS) * 100}%` }} />
                  </span>
                </>
              )}
            </>
          )}
        </div>
        {phase !== "review" && phase !== "saving" && (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {phase === "idle" || phase === "starting" ? (
              <button type="button" onClick={startPreview} disabled={phase === "starting"} className={buttonClass("brand", "lg")}>
                {phase === "starting" ? "Ligando…" : withScreen ? "Escolher a tela e ligar a prévia" : "Ligar a câmera"}
              </button>
            ) : phase === "ready" ? (
              <>
                <button type="button" onClick={countdown} className={buttonClass("brand", "lg")}>
                  <span aria-hidden className="mr-2 inline-block size-3 rounded-full bg-rose-500" />
                  Gravar
                </button>
                <button type="button" onClick={record} className={buttonClass("secondary", "lg")}>
                  Sem contagem
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopEverything();
                    setFrame(null);
                    setPhase("idle");
                  }}
                  className={buttonClass("ghost", "lg")}
                >
                  Desligar
                </button>
              </>
            ) : phase === "countdown" ? (
              <button type="button" onClick={cancelCountdown} className={buttonClass("secondary", "lg")}>
                Cancelar
              </button>
            ) : (
              <>
                {phase === "paused" ? (
                  <button type="button" onClick={resume} className={buttonClass("secondary", "lg")}>
                    Continuar
                  </button>
                ) : (
                  <button type="button" onClick={pause} className={buttonClass("secondary", "lg")}>
                    Pausar
                  </button>
                )}
                <button type="button" onClick={stop} className={buttonClass("brand", "lg")}>
                  <span aria-hidden className="mr-2 inline-block size-3 rounded-sm bg-white" />
                  Parar
                </button>
              </>
            )}
          </div>
        )}
        {(phase === "recording" || phase === "paused") && (
          <p className={`text-center ${hintClass}`}>
            {left <= 30 ? `Faltam ${Math.ceil(left)} s para o limite de 5 minutos.` : "Até 5 minutos por gravação. Pause quando precisar."}
          </p>
        )}
        {error && phase !== "review" && phase !== "saving" && (
          <p role="alert" className="text-center text-sm text-rose-700">
            {error}
          </p>
        )}
      </div>

      {/* Os ajustes da cena, ou o nome e o salvar depois de gravar. */}
      <div className="grid content-start gap-5 rounded-[28px] bg-white p-5 ring-1 ring-black/5 sm:p-6">
        {phase === "review" || phase === "saving" ? (
          <div className="grid gap-4">
            <div className="grid gap-1">
              <p className={labelCapsClass}>Pronto</p>
              <p className="text-sm text-stone-600">
                {take?.seconds ? `${clock(take.seconds)} gravados.` : "Vídeo escolhido."} Assista e, se gostar, dê um nome e salve.
              </p>
            </div>
            <label className="grid gap-1.5">
              <span className={labelClass}>Nome do vídeo</span>
              <input
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
                maxLength={80}
                disabled={phase === "saving"}
                placeholder="Ex.: Como uso o sérum de manhã"
                className={inputClass}
              />
            </label>
            <button type="button" onClick={save} disabled={phase === "saving"} className={buttonClass("brand", "lg", "w-full")}>
              {phase === "saving" ? `Salvando… ${Math.round(progress * 100)}%` : "Salvar e editar"}
            </button>
            <div className="grid grid-cols-2 gap-2">
              {take && (
                <a href={take.url} download={take.file.name} className={buttonClass("secondary", "sm", "w-full")}>
                  Baixar
                </a>
              )}
              <button type="button" onClick={again} disabled={phase === "saving"} className={buttonClass("ghost", "sm", "w-full")}>
                Gravar de novo
              </button>
            </div>
            <p className={hintClass}>
              Salvo, o vídeo abre na página dele: corte o começo e o fim, ponha legenda e música, ou faça o seu avatar falar com a
              sua voz desta gravação.
            </p>
          </div>
        ) : (
          <>
            <Group title="Cena">
              <div role="radiogroup" aria-label="Cena" className="grid gap-2">
                {SCENE_CHOICES.filter((c) => canScreen || c.id === "camera").map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={scene === c.id}
                    disabled={locked}
                    onClick={() => changeScene(c.id)}
                    className={`rounded-2xl px-4 py-3 text-left ring-1 transition disabled:opacity-60 ${
                      scene === c.id ? "bg-brand-2/5 ring-2 ring-brand-2" : "bg-white ring-black/10 hover:ring-brand-2/50"
                    }`}
                  >
                    <span className="block text-sm font-semibold text-ink">{c.title}</span>
                    <span className="block text-xs text-muted">{c.text}</span>
                  </button>
                ))}
              </div>
            </Group>

            {previewing && (
              <Group title="Aparelhos">
                {withCamera && cameras.length > 0 && (
                  <label className="grid gap-1.5">
                    <span className={labelClass}>Câmera</span>
                    <select value={cameraId} disabled={locked} onChange={(e) => changeDevice("camera", e.currentTarget.value)} className={selectClass}>
                      {cameras.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {mics.length > 0 && (
                  <label className="grid gap-1.5">
                    <span className={labelClass}>Microfone</span>
                    <select value={micId} disabled={locked} onChange={(e) => changeDevice("mic", e.currentTarget.value)} className={selectClass}>
                      {mics.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="grid gap-1.5">
                  <span className="text-xs text-muted">Volume da sua voz</span>
                  <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-black/5">
                    <span ref={meterRef} className="block h-full w-0 rounded-full bg-emerald-500 transition-[width] duration-75" />
                  </span>
                </div>
              </Group>
            )}

            {scene === "screen_camera" && (
              <Group title="Você no canto">
                <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3">
                  <span className="text-xs text-muted">Canto</span>
                  <div role="radiogroup" aria-label="Canto da câmera" className="grid w-20 grid-cols-2 gap-1">
                    {(["tl", "tr", "bl", "br"] as Corner[]).map((k) => (
                      <button
                        key={k}
                        type="button"
                        role="radio"
                        aria-checked={bubble.corner === k}
                        aria-label={CORNER_LABELS[k]}
                        title={CORNER_LABELS[k]}
                        disabled={locked}
                        onClick={() => setB({ corner: k })}
                        className={`h-7 rounded-md ring-1 transition disabled:opacity-60 ${
                          bubble.corner === k ? "bg-brand-2 ring-brand-2" : "bg-black/5 ring-black/10 hover:bg-brand-2/20"
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-xs text-muted">Tamanho</span>
                  <Segmented<BubbleSize>
                    label="Tamanho da câmera"
                    value={bubble.size}
                    disabled={locked}
                    onChange={(size) => setB({ size })}
                    options={[
                      ["s", "P"],
                      ["m", "M"],
                      ["l", "G"],
                    ]}
                  />
                  <span className="text-xs text-muted">Formato</span>
                  <Segmented<BubbleShape>
                    label="Formato da câmera"
                    value={bubble.shape}
                    disabled={locked}
                    onChange={(shape) => setB({ shape })}
                    options={[
                      ["rounded", "Retângulo"],
                      ["circle", "Círculo"],
                    ]}
                  />
                </div>
              </Group>
            )}

            {withCamera && (
              <label className="flex items-center justify-between gap-3 text-sm text-ink">
                <span>
                  Espelhar a câmera
                  <span className="block text-xs text-muted">Como no espelho. Um texto na sua mão sai ao contrário.</span>
                </span>
                <input
                  type="checkbox"
                  checked={mirror}
                  disabled={locked}
                  onChange={(e) => setMirror(e.currentTarget.checked)}
                  className="size-5 accent-[var(--color-brand-2)]"
                />
              </label>
            )}

            {(phase === "idle" || phase === "starting") && (
              <label className="grid gap-1.5">
                <span className="text-xs text-muted">Já tem o vídeo? Mande o arquivo (MP4, WebM ou MOV, até 95 MB).</span>
                <input
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime"
                  className={fileInputClass}
                  onChange={(e) => pickFile(e.currentTarget.files?.[0])}
                />
              </label>
            )}
          </>
        )}
        {error && (phase === "review" || phase === "saving") && (
          <p role="alert" className="text-sm text-rose-700">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid gap-3">
      <p className={labelCapsClass}>{title}</p>
      {children}
    </section>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex w-fit rounded-full bg-black/5 p-1">
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          disabled={disabled}
          onClick={() => onChange(v)}
          className={`rounded-full px-3 py-1 text-xs font-semibold transition disabled:opacity-60 ${
            value === v ? "bg-white text-ink shadow-sm" : "text-muted hover:text-ink"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
