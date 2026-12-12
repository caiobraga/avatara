"use client";

/**
 * "Sua voz" em Meu avatar: o criador grava uns 30 segundos lendo um texto (ou
 * usa o áudio do vídeo de consentimento), confirma que a voz é dele e clona
 * (lib/voice.ts, /api/voice). Mostra onde a voz dele está em uso (live e
 * vídeos), a prévia, e "Voltar à voz padrão".
 */
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { resetVoiceAction } from "@/app/actions";
import { buttonClass, hintClass, labelClass } from "@/components/kit";
import { toWav } from "@/lib/wav";

const MIN_SECONDS = 12;
const MAX_SECONDS = 60;
const SCRIPT =
  "Oi, gente, tudo bem? Hoje eu vou mostrar um produto que eu amei de verdade. Ele chegou ontem, eu testei com calma " +
  "e já conto tudo: o que é bom, o que podia ser melhor e para quem vale a pena. Se você tem alguma dúvida, manda no " +
  "chat que eu respondo agora. E aí, bora ver de perto? Olha só esse detalhe aqui, que coisa linda. Fica até o fim!";

type Outcome = { ok: true } | { ok: false; reason: string };
const fmt = (s: number) => `0:${String(Math.floor(s)).padStart(2, "0")}`;

export function VoicePanel({
  creatorId,
  liveClone,
  videoClone,
  previewUrl,
  hasConsentVideo,
}: {
  creatorId: string;
  liveClone: boolean;
  videoClone: boolean;
  previewUrl: string | null;
  hasConsentVideo: boolean;
}) {
  const router = useRouter();
  const [sample, setSample] = useState<{ wav: Blob; seconds: number; url: string; from: string } | null>(null);
  const [recording, setRecording] = useState<number | null>(null);
  const [itsMe, setItsMe] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ live: Outcome; videos: Outcome } | null>(null);
  const [resetting, startReset] = useTransition();
  const stopRef = useRef<() => void>(() => {});

  useEffect(() => () => stopRef.current(), []);

  async function takeSample(blob: Blob, from: string) {
    const out = await toWav(blob, MAX_SECONDS);
    if (!out) return setError("Não deu para ler o áudio. Grave de novo.");
    if (out.seconds < MIN_SECONDS) return setError(`A amostra tem ${Math.round(out.seconds)} s. Precisa de pelo menos ${MIN_SECONDS} s.`);
    if (sample) URL.revokeObjectURL(sample.url);
    setSample({ ...out, url: URL.createObjectURL(out.wav), from });
  }

  async function record() {
    setError(null);
    setResult(null);
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      const rec = new MediaRecorder(mic);
      const parts: Blob[] = [];
      const began = Date.now();
      const timer = window.setInterval(() => {
        const s = (Date.now() - began) / 1000;
        setRecording(s);
        if (s >= MAX_SECONDS) rec.stop();
      }, 250);
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        window.clearInterval(timer);
        mic.getTracks().forEach((t) => t.stop());
        setRecording(null);
        void takeSample(new Blob(parts, { type: rec.mimeType }), "gravação");
      };
      stopRef.current = () => rec.state !== "inactive" && rec.stop();
      rec.start(500);
      setRecording(0);
    } catch {
      setError("O navegador não deixou usar o microfone. Libere nas permissões do site.");
    }
  }

  async function fromConsent() {
    setError(null);
    setResult(null);
    setBusy("consent");
    const res = await fetch(`/api/voice/consent?creatorId=${encodeURIComponent(creatorId)}`).catch(() => null);
    if (!res?.ok) {
      setBusy(null);
      return setError("O vídeo de consentimento não está mais guardado. Grave a voz aqui.");
    }
    await takeSample(await res.blob(), "vídeo de consentimento");
    setBusy(null);
  }

  async function clone() {
    if (!sample || !itsMe) return;
    setError(null);
    setBusy("clone");
    const res = await fetch(`/api/voice?creatorId=${encodeURIComponent(creatorId)}&confirm=1`, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: sample.wav,
    }).catch(() => null);
    setBusy(null);
    if (!res) return setError("A conexão caiu. Tente de novo.");
    const body = (await res.json().catch(() => ({}))) as { error?: string; live?: Outcome; videos?: Outcome };
    if (!res.ok || !body.live || !body.videos) return setError(body.error ?? "Não deu para clonar agora.");
    setResult({ live: body.live, videos: body.videos });
    router.refresh();
  }

  const status = (on: boolean) => (on ? <strong className="text-emerald-700">a sua voz</strong> : <span>a voz padrão</span>);

  return (
    <div className="grid gap-4">
      <ul className="grid gap-1 text-sm text-ink">
        <li>Na live: {status(liveClone)}</li>
        <li>Nos vídeos (corpo inteiro e vídeo próprio): {status(videoClone)}</li>
      </ul>
      {previewUrl && (
        <div className="grid gap-1">
          <span className={labelClass}>Prévia na sua voz</span>
          <audio src={previewUrl} controls className="w-full" />
        </div>
      )}

      <div className="grid gap-2 rounded-2xl bg-black/[0.03] p-4">
        <span className={labelClass}>{liveClone || videoClone ? "Clonar de novo" : "Clonar a sua voz"}</span>
        <p className={hintClass}>Leia em voz alta, no seu jeito de falar, num lugar sem barulho (de 15 a 60 segundos):</p>
        <blockquote className="rounded-xl bg-white p-3 text-sm italic text-ink ring-1 ring-black/5">{SCRIPT}</blockquote>
        <div className="flex flex-wrap items-center gap-2">
          {recording === null ? (
            <button type="button" disabled={busy !== null} onClick={record} className={buttonClass("primary", "sm")}>
              Gravar a minha voz
            </button>
          ) : (
            <>
              <span className="text-sm font-semibold text-rose-700" role="status">
                Gravando {fmt(recording)} / 1:00
              </span>
              <button type="button" onClick={() => stopRef.current()} className={buttonClass("primary", "sm")}>
                Parar
              </button>
            </>
          )}
          {hasConsentVideo && recording === null && (
            <button type="button" disabled={busy !== null} onClick={fromConsent} className={buttonClass("ghost", "sm")}>
              {busy === "consent" ? "Lendo o vídeo…" : "Usar o áudio do vídeo de consentimento"}
            </button>
          )}
        </div>
        {sample && (
          <div className="grid gap-2">
            <span className="text-sm text-muted">
              Amostra ({sample.from}, {Math.round(sample.seconds)} s):
            </span>
            <audio src={sample.url} controls className="w-full" />
            <label className="flex items-start gap-2 text-sm text-ink">
              <input type="checkbox" checked={itsMe} onChange={(e) => setItsMe(e.currentTarget.checked)} className="mt-1" />
              Esta é a minha voz, e eu autorizo usar o clone dela no meu avatar (na live e nos vídeos).
            </label>
            <button type="button" disabled={!itsMe || busy !== null} onClick={clone} className={buttonClass("primary", "sm")}>
              {busy === "clone" ? "Clonando… (até 1 minuto)" : "Clonar a minha voz"}
            </button>
          </div>
        )}
      </div>

      {result && (
        <ul className="grid gap-1 text-sm">
          <li className={result.live.ok ? "text-emerald-700" : "text-amber-800"}>
            Live: {result.live.ok ? "agora com a sua voz." : result.live.reason}
          </li>
          <li className={result.videos.ok ? "text-emerald-700" : "text-amber-800"}>
            Vídeos: {result.videos.ok ? "agora com a sua voz." : result.videos.reason}
          </li>
        </ul>
      )}
      {error && <p className="text-sm text-rose-700">{error}</p>}

      {(liveClone || videoClone) && (
        <button
          type="button"
          disabled={resetting}
          onClick={() =>
            startReset(async () => {
              const r = await resetVoiceAction(creatorId);
              if (r?.error) setError(r.error);
              setResult(null);
            })
          }
          className={`${buttonClass("ghost", "sm")} justify-self-start`}
        >
          {resetting ? "Voltando…" : "Voltar à voz padrão"}
        </button>
      )}
      <p className={hintClass}>
        A amostra é apagada logo depois de clonar. Na live, o clone usa a Anam; nos vídeos, a MiniMax. Se um dos dois não der
        certo, aquele continua com a voz padrão.
      </p>
    </div>
  );
}
