"use client";

/**
 * "Meu vídeo, fala nova" (lib/own-video.ts): o criador escolhe um vídeo que ele
 * gravou (câmera ou tela com o rosto aparecendo) e escreve o que quer falar. O
 * navegador tira do vídeo um trecho do áudio (WAV) para clonar a voz, manda os
 * dois arquivos para /api/own-video e cria o pedido com o Pix. A IA troca a fala
 * e sincroniza a boca; o vídeo sai com o selo de IA.
 */
import { startTransition, useActionState, useState } from "react";
import { createOwnVideoAction, type FormState } from "@/app/actions";
import { FormError } from "@/components/client";
import { SiteRecorder } from "@/components/creator/SiteRecorder";
import { buttonClass, fileInputClass, hintClass, inputClass, labelClass, textareaClass } from "@/components/kit";

const MAX_BYTES = 95 * 1024 * 1024;
const MAX_SECONDS = 180;
const TYPES = ["video/mp4", "video/quicktime", "video/webm"];
/** A MiniMax pede pelo menos 10 s de fala para clonar; usamos até 60 s. */
const CLONE_MIN_SECONDS = 10;
const CLONE_MAX_SECONDS = 60;
const CLONE_RATE = 22_050;

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Igual a lib/pricing.ts: 2,5 palavras por segundo, no mínimo 5 s, minutos para cima. */
function minutesOf(words: number): number {
  return Math.max(1, Math.ceil(Math.max(5, Math.round(words / 2.5)) / 60));
}

/** O áudio do vídeo em WAV mono 16 bits, até 60 s; null se o navegador não lê o áudio. */
async function voiceSample(file: File): Promise<{ wav: Blob; seconds: number } | null> {
  try {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    await ctx.close();
    const seconds = Math.min(decoded.duration, CLONE_MAX_SECONDS);
    const offline = new OfflineAudioContext(1, Math.ceil(seconds * CLONE_RATE), CLONE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const pcm = (await offline.startRendering()).getChannelData(0);
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const text = (at: number, s: string) => [...s].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)));
    text(0, "RIFF");
    out.setUint32(4, 36 + pcm.length * 2, true);
    text(8, "WAVE");
    text(12, "fmt ");
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, 1, true);
    out.setUint32(24, CLONE_RATE, true);
    out.setUint32(28, CLONE_RATE * 2, true);
    out.setUint16(32, 2, true);
    out.setUint16(34, 16, true);
    text(36, "data");
    out.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return { wav: new Blob([out.buffer], { type: "audio/wav" }), seconds };
  } catch {
    return null;
  }
}

/** Manda um arquivo para /api/own-video e devolve a chave; o progresso vai de 0 a 1. */
function upload(creatorId: string, kind: "video" | "audio", file: Blob, onProgress: (p: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/own-video?creatorId=${encodeURIComponent(creatorId)}&kind=${kind}`);
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      const body = (() => {
        try {
          return JSON.parse(xhr.responseText) as { key?: string; error?: string };
        } catch {
          return {};
        }
      })();
      if (xhr.status === 200 && body.key) resolve(body.key);
      else reject(new Error(body.error ?? "O envio não deu certo. Tente de novo."));
    };
    xhr.onerror = () => reject(new Error("A conexão caiu no envio. Tente de novo."));
    xhr.send(file);
  });
}

export function OwnVideoForm({
  creatorId,
  perMinuteCents,
  stockVoice,
}: {
  creatorId: string;
  /** O minuto do vídeo próprio (provedor "sync"), em centavos. */
  perMinuteCents: number;
  /** Há voz padrão do avatar para quando o vídeo não tem a voz do criador. */
  stockVoice: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createOwnVideoAction, null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [sample, setSample] = useState<{ wav: Blob; seconds: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [voice, setVoice] = useState<"clone" | "stock">("clone");
  const [fala, setFala] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const words = fala.trim().split(/\s+/).filter(Boolean).length;
  const minutes = minutesOf(words);
  const price = Math.max(100, minutes * perMinuteCents);
  const canClone = sample !== null && sample.seconds >= CLONE_MIN_SECONDS;
  const chosenVoice = canClone ? voice : "stock";
  const voiceOk = chosenVoice === "clone" || stockVoice;
  const busy = pending || progress !== null;

  /** `knownSeconds`: a duração de uma gravação do site (o WebM gravado no navegador não diz a duração). */
  async function pick(f: File | undefined, knownSeconds?: number) {
    setError(null);
    setSample(null);
    if (preview) URL.revokeObjectURL(preview);
    setPreview(null);
    setFile(null);
    if (!f) return;
    if (!TYPES.includes(f.type)) return setError("Mande o vídeo em MP4, MOV ou WebM.");
    if (f.size > MAX_BYTES) return setError("O vídeo passa de 95 MB. Mande um mais curto ou grave em qualidade menor.");
    const url = URL.createObjectURL(f);
    const seconds = knownSeconds ?? await new Promise<number>((resolve) => {
      const v = document.createElement("video");
      v.preload = "metadata";
      v.onloadedmetadata = () => resolve(v.duration);
      v.onerror = () => resolve(NaN);
      v.src = url;
    });
    if (!Number.isFinite(seconds) || seconds > MAX_SECONDS) {
      URL.revokeObjectURL(url);
      return setError(Number.isFinite(seconds) ? "O vídeo passa de 3 minutos. Corte e mande de novo." : "Não deu para abrir este vídeo.");
    }
    setFile(f);
    setPreview(url);
    setReading(true);
    setSample(await voiceSample(f));
    setReading(false);
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!file || busy) return;
    setError(null);
    const data = new FormData(e.currentTarget);
    try {
      setProgress(0);
      const audioPart = chosenVoice === "clone" && sample ? 0.05 : 0;
      const videoKey = await upload(creatorId, "video", file, (p) => setProgress(p * (1 - audioPart)));
      data.set("videoKey", videoKey);
      data.set("voice", chosenVoice);
      if (chosenVoice === "clone" && sample) {
        data.set("audioKey", await upload(creatorId, "audio", sample.wav, (p) => setProgress(1 - audioPart + p * audioPart)));
      }
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : "O envio não deu certo.");
      return;
    }
    setProgress(null);
    startTransition(() => action(data));
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <input type="hidden" name="creatorId" value={creatorId} />
      <div className="grid gap-1.5">
        <span className={labelClass}>Grave aqui</span>
        <SiteRecorder disabled={busy} onDone={(f, secs) => pick(f, secs)} />
      </div>
      <label className="grid gap-1.5">
        <span className={labelClass}>Ou mande um vídeo que você já gravou</span>
        <input
          type="file"
          accept="video/mp4,video/quicktime,video/webm"
          className={fileInputClass}
          disabled={busy}
          onChange={(e) => pick(e.currentTarget.files?.[0])}
        />
        <span className={hintClass}>
          Grave com a câmera ou grave a tela com o seu rosto aparecendo (até 3 minutos e 95 MB). O rosto precisa aparecer de
          frente e sem a mão na boca.
        </span>
      </label>

      {preview && (
        <video src={preview} controls playsInline className="mx-auto max-h-72 rounded-2xl bg-black ring-1 ring-black/5" />
      )}

      {file && (
        <fieldset className="grid gap-2" disabled={busy}>
          <legend className={`mb-1 ${labelClass}`}>Voz</legend>
          {reading ? (
            <p className={hintClass}>Ouvindo o vídeo…</p>
          ) : (
            <>
              <label className="flex items-start gap-2 text-sm text-ink">
                <input type="radio" name="voiceChoice" checked={chosenVoice === "clone"} disabled={!canClone} onChange={() => setVoice("clone")} />
                <span>
                  A minha voz, copiada deste vídeo
                  {!canClone && (
                    <span className="block text-xs text-muted">
                      {sample ? "Precisa de pelo menos 10 segundos de você falando." : "Este navegador não conseguiu ler o áudio do vídeo."}
                    </span>
                  )}
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm text-ink">
                <input type="radio" name="voiceChoice" checked={chosenVoice === "stock"} disabled={!stockVoice} onChange={() => setVoice("stock")} />
                <span>
                  A voz padrão do avatar
                  {!stockVoice && <span className="block text-xs text-muted">Indisponível para este avatar.</span>}
                </span>
              </label>
            </>
          )}
        </fieldset>
      )}

      <label className="grid gap-1.5">
        <span className={labelClass}>O que você vai falar</span>
        <textarea
          name="fala"
          value={fala}
          onChange={(e) => setFala(e.currentTarget.value)}
          rows={5}
          maxLength={6000}
          required
          disabled={busy}
          placeholder="Ex.: Gente, olha esse sérum que eu estou usando há uma semana…"
          className={textareaClass}
        />
      </label>
      <label className="grid gap-1.5">
        <span className={labelClass}>Do que é o vídeo (opcional)</span>
        <input name="productName" maxLength={120} disabled={busy} placeholder="Ex.: Sérum Vitamina C" className={inputClass} />
      </label>
      <label className="flex items-start gap-2 text-sm text-ink">
        <input type="checkbox" name="itsMe" required disabled={busy} />
        <span>Sou eu no vídeo e autorizo a IA a usar o meu rosto e a minha voz nele.</span>
      </label>

      <p className={hintClass}>
        {words} palavras · cerca de {minutes === 1 ? "1 minuto" : `${minutes} minutos`} ·{" "}
        <strong className="text-ink tabular-nums">{brl(price)}</strong> no Pix. Sai com o selo “Avatar de IA · #publi”.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={!file || reading || busy || words < 3 || !voiceOk} aria-busy={busy} className={buttonClass("primary", "sm")}>
          {progress !== null
            ? `Enviando o vídeo… ${Math.round(progress * 100)}%`
            : pending
              ? "Criando o pedido…"
              : `Fazer o vídeo e pagar ${brl(price)}`}
        </button>
        <FormError message={error ?? state?.error} />
      </div>
    </form>
  );
}
