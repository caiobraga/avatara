"use client";

/**
 * "Com o meu avatar" na página de uma gravação:
 * - AvatarVoiceForm: tira o áudio da gravação (WAV, no navegador), manda para o
 *   R2 e cria o pedido pago por Pix (o avatar fala esse áudio, com a boca em
 *   sincronia, lib/market.ts createAvatarVoiceOrder).
 * - ScreenAvatarComposer: numa gravação da tela, junta o vídeo pronto do avatar
 *   no lugar do quadro da câmera, com o som da gravação, e salva como gravação nova.
 */
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useRef, useState } from "react";
import { createAvatarVoiceAction, type FormState } from "@/app/actions";
import { FormError } from "@/components/client";
import { buttonClass, hintClass } from "@/components/kit";
import { toWav } from "@/lib/wav";

const MAX_SECONDS = 59;

export interface EngineChoice {
  id: "kling" | "omnihuman";
  label: string;
  description: string;
  price: string;
}

function uploadAudio(creatorId: string, wav: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/own-video?creatorId=${encodeURIComponent(creatorId)}&kind=audio`);
    xhr.setRequestHeader("Content-Type", "audio/wav");
    xhr.onload = () => {
      let body: { key?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status === 200 && body.key) resolve(body.key);
      else reject(new Error(body.error ?? "O envio do áudio não deu certo."));
    };
    xhr.onerror = () => reject(new Error("A conexão caiu no envio. Tente de novo."));
    xhr.send(wav);
  });
}

export function AvatarVoiceForm({
  recordingId,
  creatorId,
  videoSrc,
  seconds,
  engines,
  screen,
  freeLeft,
}: {
  recordingId: string;
  creatorId: string;
  videoSrc: string;
  seconds: number | null;
  engines: EngineChoice[];
  screen: boolean;
  freeLeft: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createAvatarVoiceAction, null);
  const [engine, setEngine] = useState<EngineChoice["id"]>(engines[0]?.id ?? "kling");
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tooLong = seconds !== null && seconds > MAX_SECONDS;
  const chosen = engines.find((e) => e.id === engine);
  const free = freeLeft >= Math.max(1, Math.ceil((seconds ?? 1) / 60));

  async function go() {
    setError(null);
    try {
      setStep("Tirando o áudio da gravação…");
      const blob = await (await fetch(videoSrc)).blob();
      const out = await toWav(blob, MAX_SECONDS + 1);
      if (!out) throw new Error("Não deu para ler o áudio desta gravação.");
      if (out.seconds > MAX_SECONDS) throw new Error(`A gravação passa de ${MAX_SECONDS} s. Corte no editor e salve.`);
      setStep("Enviando o áudio…");
      const audioKey = await uploadAudio(creatorId, out.wav);
      setStep("Criando o pedido…");
      const data = new FormData();
      data.set("recordingId", recordingId);
      data.set("audioKey", audioKey);
      data.set("seconds", String(out.seconds));
      data.set("provider", engine);
      startTransition(() => action(data));
    } catch (err) {
      setStep(null);
      setError(err instanceof Error ? err.message : "Não deu certo. Tente de novo.");
    }
  }

  if (!engines.length) return <p className={hintClass}>Indisponível no momento.</p>;
  return (
    <div className="grid gap-3">
      <p className="text-sm text-ink">
        {screen
          ? "O seu avatar fala o áudio desta gravação. Quando ficar pronto, ele entra no lugar do quadro da sua câmera, por cima da tela."
          : "O seu avatar fala o áudio desta gravação, com a boca em sincronia: a sua voz e o seu jeito de falar, com o rosto do avatar."}
      </p>
      <fieldset className="grid gap-2" disabled={pending || step !== null}>
        {engines.map((e) => (
          <label key={e.id} className="flex items-start gap-3 rounded-2xl bg-white p-3 ring-1 ring-black/5">
            <input type="radio" name="engine" checked={engine === e.id} onChange={() => setEngine(e.id)} className="mt-1" />
            <span className="grid flex-1 gap-0.5">
              <span className="flex flex-wrap justify-between gap-2 text-sm font-semibold text-ink">
                {e.label} <span className="tabular-nums">{e.price}/min</span>
              </span>
              <span className="text-xs text-muted">{e.description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {tooLong ? (
        <p className="text-sm text-amber-800">
          Com o avatar, vai até {MAX_SECONDS} segundos, e esta gravação tem {seconds} s. Corte no editor aqui embaixo, salve no
          site e volte.
        </p>
      ) : (
        <button type="button" onClick={go} disabled={pending || step !== null} className={buttonClass("primary", "sm")}>
          {step ?? (pending ? "Criando o pedido…" : free
              ? "Fazer com o meu avatar (grátis)"
              : `Fazer com o meu avatar${chosen ? ` (${chosen.price}/min, por Pix)` : ""}`)}
        </button>
      )}
      <FormError message={error ?? state?.error} />
      <p className={hintClass}>
        {freeLeft > 0
          ? `Você ainda tem ${freeLeft} min grátis este mês; depois, Pix por minuto. `
          : "Os minutos grátis deste mês acabaram: Pix por minuto. "}
        Começa sozinho (depois do Pix, quando houver) e leva alguns minutos. O vídeo sai com o selo de IA.
      </p>
    </div>
  );
}

/** Desenha `v` cobrindo o retângulo (corta o que sobra), com cantos arredondados. */
export function drawCover(g: CanvasRenderingContext2D, v: HTMLVideoElement, x: number, y: number, w: number, h: number) {
  const vw = v.videoWidth || w;
  const vh = v.videoHeight || h;
  const scale = Math.max(w / vw, h / vh);
  const sw = w / scale;
  const sh = h / scale;
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, w * 0.08);
  g.clip();
  g.drawImage(v, (vw - sw) / 2, (vh - sh) / 3, sw, sh, x, y, w, h);
  g.restore();
  g.lineWidth = Math.max(2, w * 0.012);
  g.strokeStyle = "#fff";
  g.beginPath();
  g.roundRect(x, y, w, h, w * 0.08);
  g.stroke();
}

async function loadVideo(src: string): Promise<HTMLVideoElement> {
  const url = URL.createObjectURL(await (await fetch(src)).blob());
  const v = document.createElement("video");
  v.src = url;
  v.playsInline = true;
  v.preload = "auto";
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error("Não deu para abrir um dos vídeos."));
  });
  return v;
}

export function ScreenAvatarComposer({
  creatorId,
  recordingSrc,
  avatarSrc,
  box,
  title,
}: {
  creatorId: string;
  recordingSrc: string;
  avatarSrc: string;
  box: { x: number; y: number; w: number; h: number };
  title: string;
}) {
  const router = useRouter();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function compose() {
    setError(null);
    setProgress(0);
    try {
      const [screen, avatar] = await Promise.all([loadVideo(recordingSrc), loadVideo(avatarSrc)]);
      avatar.muted = true;
      const c = canvasRef.current!;
      c.width = screen.videoWidth;
      c.height = screen.videoHeight;
      const g = c.getContext("2d")!;
      const ac = new AudioContext();
      const dest = ac.createMediaStreamDestination();
      ac.createMediaElementSource(screen).connect(dest);
      const type = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((t) =>
        MediaRecorder.isTypeSupported(t),
      );
      if (!type) throw new Error("Este navegador não grava vídeo.");
      const stream = new MediaStream([...c.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
      const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 2_500_000 });
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      const stopped = new Promise<void>((r) => (rec.onstop = () => r()));
      // O relógio do desenho é o do áudio: segue com a aba em segundo plano.
      const tick = ac.createScriptProcessor(1024, 1, 1);
      const mute = ac.createGain();
      mute.gain.value = 0;
      tick.connect(mute);
      mute.connect(ac.destination);
      tick.onaudioprocess = () => {
        g.drawImage(screen, 0, 0, c.width, c.height);
        // Um pouco maior que o quadro da câmera, para nenhuma borda dela aparecer.
        const pad = box.w * c.width * 0.015;
        drawCover(g, avatar, box.x * c.width - pad, box.y * c.height - pad, box.w * c.width + pad * 2, box.h * c.height + pad * 2);
        setProgress(Math.min(1, screen.currentTime / (screen.duration || 1)));
      };
      await ac.resume();
      rec.start(1000);
      await Promise.all([screen.play(), avatar.play()]);
      await new Promise<void>((r) => (screen.onended = () => r()));
      rec.stop();
      await stopped;
      tick.disconnect();
      await ac.close();
      const blob = new Blob(parts, { type: type.split(";")[0] });
      const q = new URLSearchParams({
        creatorId,
        title: `${title} (com o avatar)`.slice(0, 80),
        seconds: String(Math.round(screen.duration)),
        layout: JSON.stringify({ kind: "upload" }),
      });
      const res = await fetch(`/api/recordings?${q}`, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !body.id) throw new Error(body.error ?? "Não deu para salvar o vídeo montado.");
      router.push(`/criador/videos/${body.id}`);
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : "Não deu para montar o vídeo.");
    }
  }

  return (
    <div className="grid gap-3">
      <canvas ref={canvasRef} className={progress === null ? "hidden" : "mx-auto max-h-72 max-w-full rounded-2xl bg-black"} />
      <button type="button" onClick={compose} disabled={progress !== null} className={buttonClass("primary", "sm")}>
        {progress === null ? "Montar: o avatar no lugar da câmera" : `Montando… ${Math.round(progress * 100)}%`}
      </button>
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <p className={hintClass}>
        A montagem toca a gravação do início ao fim, então leva o tempo do vídeo; deixe esta aba aberta. O resultado vira uma
        gravação nova, e esta continua igual.
      </p>
    </div>
  );
}
