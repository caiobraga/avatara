"use client";

/**
 * Gravar o vídeo direto no site, para o vídeo próprio (OwnVideoForm):
 * - "Câmera": a câmera e o microfone, como num celular.
 * - "Tela e câmera": a tela (uma aba, janela ou a tela inteira) com a câmera
 *   grande no canto, para a IA achar o rosto, e o microfone. As duas imagens se
 *   juntam num canvas; o relógio do desenho é o do áudio (um ScriptProcessor),
 *   que continua batendo com a aba do site em segundo plano, quando o navegador
 *   segura o requestAnimationFrame e os timers.
 * Para no teto (3 minutos, ou o que a tela pedir). Devolve um arquivo MP4 (ou WebM, quando o navegador não grava MP4).
 */
import { useEffect, useRef, useState } from "react";
import { buttonClass, hintClass } from "@/components/kit";
import type { RecordingLayout } from "@/db/schema";

const DEFAULT_MAX_SECONDS = 180;
/** O lado maior do vídeo da tela: 1280 px mantém o arquivo leve (3 min ≈ 60 MB). */
const SCREEN_MAX_SIDE = 1280;
/** A câmera ocupa um terço da largura na gravação da tela. */
const CAMERA_SHARE = 0.34;

type Mode = "camera" | "screen";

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

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function SiteRecorder({
  onDone,
  disabled,
  maxSeconds: MAX_SECONDS = DEFAULT_MAX_SECONDS,
}: {
  /** `layout`: câmera, ou tela com o quadro da câmera (em frações do vídeo), para o avatar entrar no lugar dele. */
  onDone: (file: File, seconds: number, layout: RecordingLayout) => void;
  disabled?: boolean;
  /** O teto da gravação (padrão 3 minutos, o do vídeo próprio). */
  maxSeconds?: number;
}) {
  const previewRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const cleanup = useRef<() => void>(() => {});
  const recorder = useRef<MediaRecorder | null>(null);
  const layoutRef = useRef<RecordingLayout>({ kind: "camera" });
  const [mode, setMode] = useState<Mode | null>(null);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [canScreen, setCanScreen] = useState(false);

  useEffect(() => {
    // Só depois de montar: no servidor não existe navigator.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lê o navegador uma vez
    setCanScreen(typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getDisplayMedia));
    return () => cleanup.current();
  }, []);

  async function start(next: Mode) {
    setError(null);
    const type = recorderType();
    if (!type || !navigator.mediaDevices?.getUserMedia) {
      setError("Este navegador não grava vídeo. Use o Chrome, o Edge ou o Safari atualizado, ou mande um arquivo.");
      return;
    }
    const stops: (() => void)[] = [];
    const stopAll = () => stops.splice(0).forEach((f) => f());
    try {
      let stream: MediaStream;
      layoutRef.current = { kind: "camera" };
      if (next === "camera") {
        const cam = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 1280 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        stops.push(() => cam.getTracks().forEach((t) => t.stop()));
        stream = cam;
        setMode("camera");
        if (previewRef.current) {
          previewRef.current.srcObject = cam;
          await previewRef.current.play().catch(() => {});
        }
      } else {
        // A tela primeiro: o navegador só abre o seletor com o toque ainda "fresco".
        const screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
        stops.push(() => screen.getTracks().forEach((t) => t.stop()));
        const cam = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        stops.push(() => cam.getTracks().forEach((t) => t.stop()));
        setMode("screen");
        const screenVideo = document.createElement("video");
        const camVideo = document.createElement("video");
        for (const [v, s] of [
          [screenVideo, screen],
          [camVideo, cam],
        ] as const) {
          v.muted = true;
          v.playsInline = true;
          v.srcObject = s;
          await v.play();
        }
        const c = canvasRef.current!;
        const scale = Math.min(1, SCREEN_MAX_SIDE / Math.max(screenVideo.videoWidth, screenVideo.videoHeight));
        c.width = Math.round((screenVideo.videoWidth * scale) / 2) * 2;
        c.height = Math.round((screenVideo.videoHeight * scale) / 2) * 2;
        const g = c.getContext("2d")!;
        const draw = () => {
          g.drawImage(screenVideo, 0, 0, c.width, c.height);
          const w = Math.round(c.width * CAMERA_SHARE);
          const h = Math.round((w * (camVideo.videoHeight || 3)) / (camVideo.videoWidth || 4));
          const x = c.width - w - Math.round(c.width * 0.02);
          const y = c.height - h - Math.round(c.width * 0.02);
          layoutRef.current = { kind: "screen", box: { x: x / c.width, y: y / c.height, w: w / c.width, h: h / c.height } };
          g.save();
          g.beginPath();
          g.roundRect(x, y, w, h, w * 0.08);
          g.clip();
          // Espelhada, como a pessoa se vê.
          g.translate(x + w, y);
          g.scale(-1, 1);
          g.drawImage(camVideo, 0, 0, w, h);
          g.restore();
          g.lineWidth = Math.max(2, w * 0.012);
          g.strokeStyle = "#fff";
          g.beginPath();
          g.roundRect(x, y, w, h, w * 0.08);
          g.stroke();
        };
        // O relógio do áudio bate ~47 vezes por segundo mesmo com a aba escondida.
        const clock = new AudioContext();
        const tick = clock.createScriptProcessor(1024, 1, 1);
        const mute = clock.createGain();
        mute.gain.value = 0;
        tick.onaudioprocess = draw;
        tick.connect(mute);
        mute.connect(clock.destination);
        await clock.resume();
        stops.push(() => {
          tick.disconnect();
          void clock.close();
        });
        draw();
        stream = new MediaStream([...c.captureStream(30).getVideoTracks(), ...cam.getAudioTracks()]);
        // Parar de compartilhar a tela (botão do navegador) encerra a gravação.
        screen.getVideoTracks()[0]?.addEventListener("ended", () => recorder.current?.stop());
      }

      const parts: Blob[] = [];
      const rec = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: MAX_SECONDS > 180 ? 2_000_000 : 2_500_000 });
      recorder.current = rec;
      const began = Date.now();
      const timer = window.setInterval(() => {
        const s = (Date.now() - began) / 1000;
        setSeconds(s);
        if (s >= MAX_SECONDS) rec.stop();
      }, 250);
      stops.push(() => window.clearInterval(timer));
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        const took = (Date.now() - began) / 1000;
        stopAll();
        recorder.current = null;
        setRecording(false);
        setMode(null);
        if (previewRef.current) previewRef.current.srcObject = null;
        const file = new File(parts, `gravacao.${type.ext}`, { type: type.base });
        if (took < 3 || file.size === 0) setError("A gravação ficou curta demais. Grave de novo.");
        else onDone(file, Math.min(took, MAX_SECONDS), layoutRef.current);
      };
      cleanup.current = () => {
        if (rec.state !== "inactive") rec.stop();
        stopAll();
      };
      rec.start(1000);
      setSeconds(0);
      setRecording(true);
    } catch (err) {
      stopAll();
      setMode(null);
      const denied = err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "SecurityError");
      setError(
        denied
          ? "O navegador não deixou usar a câmera, o microfone ou a tela. Libere nas permissões do site e tente de novo."
          : "Não deu para começar a gravação. Confira a câmera e o microfone.",
      );
    }
  }

  return (
    <div className="grid gap-3">
      {!recording ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={disabled} onClick={() => start("camera")} className={buttonClass("primary", "sm")}>
            Gravar com a câmera
          </button>
          {canScreen && (
            <button type="button" disabled={disabled} onClick={() => start("screen")} className={buttonClass("ghost", "sm")}>
              Gravar a tela e a câmera
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-rose-700" role="status">
            <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-rose-600" /> Gravando {fmt(seconds)} / {fmt(MAX_SECONDS)}
          </span>
          <button type="button" onClick={() => recorder.current?.stop()} className={buttonClass("primary", "sm")}>
            Parar
          </button>
        </div>
      )}
      <video
        ref={previewRef}
        muted
        playsInline
        className={mode === "camera" ? "mx-auto max-h-72 -scale-x-100 rounded-2xl bg-black" : "hidden"}
      />
      <canvas ref={canvasRef} className={mode === "screen" ? "mx-auto max-h-72 max-w-full rounded-2xl bg-black" : "hidden"} />
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <p className={hintClass}>
        Fale olhando para a câmera, com o rosto de frente e bem iluminado. Na gravação da tela, a câmera fica grande no canto
        para a IA achar o seu rosto; o som vem só do microfone.
      </p>
    </div>
  );
}
