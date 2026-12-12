"use client";

/**
 * "Gravar um vídeo" na página Vídeos: o criador grava no site (câmera, ou tela
 * com a câmera no canto) com a própria voz, ou manda um arquivo, dá um nome e
 * salva. Sem IA e sem cobrança (lib/recordings.ts). Salvo, abre a página de
 * detalhes, com o editor.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SiteRecorder } from "@/components/creator/SiteRecorder";
import { buttonClass, fileInputClass, hintClass, inputClass, labelClass } from "@/components/kit";
import type { RecordingLayout } from "@/db/schema";

const MAX_SECONDS = 300;
const MAX_BYTES = 95 * 1024 * 1024;
const TYPES = ["video/mp4", "video/webm", "video/quicktime"];

/** Manda o vídeo para /api/recordings e devolve o id da gravação. */
function send(url: string, file: Blob, onProgress: (p: number) => void): Promise<string> {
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

export function RecordingStudio({ creatorId }: { creatorId: string }) {
  const router = useRouter();
  const [video, setVideo] = useState<{ file: File; seconds: number | null; url: string; layout: RecordingLayout } | null>(null);
  const [title, setTitle] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  function take(file: File, seconds: number | null, layout: RecordingLayout = { kind: "upload" }) {
    setError(null);
    if (!TYPES.includes(file.type)) return setError("Mande o vídeo em MP4, WebM ou MOV.");
    if (file.size > MAX_BYTES) return setError("O vídeo passa de 95 MB. Grave um mais curto.");
    if (video) URL.revokeObjectURL(video.url);
    setVideo({ file, seconds, url: URL.createObjectURL(file), layout });
  }

  async function save() {
    if (!video) return;
    setError(null);
    setProgress(0);
    const q = new URLSearchParams({ creatorId, title, layout: JSON.stringify(video.layout) });
    if (video.seconds) q.set("seconds", String(Math.round(video.seconds)));
    try {
      const id = await send(`/api/recordings?${q}`, video.file, setProgress);
      router.push(`/criador/videos/${id}`);
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : "O envio não deu certo.");
    }
  }

  const busy = progress !== null;
  return (
    <div className="grid gap-4">
      {!video ? (
        <>
          <SiteRecorder maxSeconds={MAX_SECONDS} disabled={busy} onDone={(f, secs, layout) => take(f, secs, layout)} />
          <label className="grid gap-1.5">
            <span className={labelClass}>Ou mande um vídeo que você já gravou</span>
            <input
              type="file"
              accept="video/mp4,video/webm,video/quicktime"
              className={fileInputClass}
              onChange={(e) => {
                const f = e.currentTarget.files?.[0];
                if (f) take(f, null);
              }}
            />
          </label>
        </>
      ) : (
        <>
          <video src={video.url} controls playsInline className="mx-auto max-h-80 rounded-2xl bg-black ring-1 ring-black/5" />
          <label className="grid gap-1.5">
            <span className={labelClass}>Nome do vídeo</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.currentTarget.value)}
              maxLength={80}
              disabled={busy}
              placeholder="Ex.: Unboxing do sérum"
              className={inputClass}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={save} disabled={busy} className={buttonClass("primary", "sm")}>
              {busy ? `Salvando… ${Math.round((progress ?? 0) * 100)}%` : "Salvar e editar"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                URL.revokeObjectURL(video.url);
                setVideo(null);
              }}
              className={buttonClass("ghost", "sm")}
            >
              Gravar de novo
            </button>
          </div>
        </>
      )}
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <p className={hintClass}>
        Grátis, com a sua voz e sem IA. Até 5 minutos. Os vídeos ficam só com você: depois de salvar, corte, ponha legenda e
        música na página do vídeo.
      </p>
    </div>
  );
}
