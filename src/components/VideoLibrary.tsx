"use client";

import { useEffect, useRef, useState } from "react";
import { useDialog } from "./dialog";

/**
 * "Meus vídeos" na Minha área: os vídeos exportados no estúdio e guardados neste
 * navegador (lib/videos.ts). Assistir abre um player num modal; baixar e apagar
 * ficam em cada cartão.
 */

export interface LibraryVideo {
  id: string;
  title: string;
  creatorName: string;
  createdAt: string;
  durationMs: number;
  sizeBytes: number;
  hasThumb: boolean;
}

function clock(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function when(iso: string): string {
  // O SQLite grava "AAAA-MM-DD HH:MM:SS" em UTC, sem o "Z".
  const d = new Date(iso.includes("T") ? iso : `${iso.replace(" ", "T")}Z`);
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
}

export function VideoLibrary({ initial }: { initial: LibraryVideo[] }) {
  const [videos, setVideos] = useState(initial);
  const [playing, setPlaying] = useState<LibraryVideo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialog = useDialog();

  const remove = async (v: LibraryVideo) => {
    const ok = await dialog.confirm({
      title: `Apagar "${v.title}"?`,
      message: "O vídeo sai de Meus vídeos e do nosso armazenamento. Se você baixou uma cópia, ela continua com você.",
      confirmLabel: "Apagar o vídeo",
      tone: "danger",
    });
    if (!ok) return;
    setError(null);
    const res = await fetch(`/api/videos/${v.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      setError("Não deu para apagar agora. Tente de novo.");
      return;
    }
    setVideos((list) => list.filter((x) => x.id !== v.id));
  };

  if (!videos.length) {
    return (
      <p className="text-sm text-stone-500">
        Nenhum vídeo guardado ainda. Quando você exporta um vídeo no estúdio, ele aparece aqui.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <ul className="grid gap-3 sm:grid-cols-2">
        {videos.map((v) => (
          <li key={v.id} className="overflow-hidden rounded-2xl bg-stone-50 ring-1 ring-black/5">
            <button
              type="button"
              onClick={() => setPlaying(v)}
              className="group relative block aspect-video w-full bg-ink"
              aria-label={`Assistir ${v.title}`}
            >
              {v.hasThumb && (
                // eslint-disable-next-line @next/next/no-img-element -- capa servida pela rota privada
                <img src={`/api/videos/${v.id}/thumb`} alt="" loading="lazy" className="size-full object-cover opacity-90 group-hover:opacity-100" />
              )}
              <span className="absolute inset-0 grid place-items-center">
                <span className="grid size-12 place-items-center rounded-full bg-white/90 text-lg text-ink shadow-lg">▶</span>
              </span>
              <span className="absolute bottom-2 right-2 rounded-md bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white">{clock(v.durationMs)}</span>
            </button>
            <div className="flex items-start gap-2 p-3">
              <div className="mr-auto min-w-0">
                <p className="truncate text-sm font-medium" title={v.title}>
                  {v.title}
                </p>
                <p className="text-xs text-stone-500">
                  {v.creatorName} · {when(v.createdAt)} · {(v.sizeBytes / 1024 / 1024).toFixed(1)} MB
                </p>
              </div>
              <a
                href={`/api/videos/${v.id}/file?download=1`}
                className="rounded-full bg-white px-3 py-1.5 text-xs font-medium ring-1 ring-black/10 hover:bg-stone-100"
                aria-label={`Baixar ${v.title}`}
              >
                ⬇ Baixar
              </a>
              <button
                type="button"
                onClick={() => void remove(v)}
                className="rounded-full bg-white px-3 py-1.5 text-xs text-red-700 ring-1 ring-red-200 hover:bg-red-50"
                aria-label={`Apagar ${v.title}`}
              >
                Apagar
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {dialog.element}
      {playing && <Player video={playing} onClose={() => setPlaying(null)} />}
    </div>
  );
}

function Player({ video, onClose }: { video: LibraryVideo; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={video.title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className="m-auto w-[min(64rem,calc(100vw-2rem))] animate-dialog-in rounded-3xl bg-ink p-0 text-white shadow-2xl backdrop:animate-backdrop-in backdrop:bg-ink/70 backdrop:backdrop-blur-sm motion-reduce:animate-none"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <p className="mr-auto truncate text-sm font-medium">{video.title}</p>
        <a href={`/api/videos/${video.id}/file?download=1`} className="rounded-full bg-white/10 px-3 py-1.5 text-xs hover:bg-white/20">
          ⬇ Baixar
        </a>
        <button type="button" onClick={onClose} className="rounded-full bg-white/10 px-3 py-1.5 text-xs hover:bg-white/20" aria-label="Fechar">
          ✕ Fechar
        </button>
      </div>
      <video src={`/api/videos/${video.id}/file`} controls autoPlay playsInline className="block max-h-[75vh] w-full bg-black" />
    </dialog>
  );
}
