"use client";

import { useEffect, useRef, useState } from "react";
import { useDialog } from "@/components/dialog";

/**
 * Visuais do avatar: o principal (do vídeo de consentimento) e os que a pessoa
 * criou gravando alguns segundos com outra roupa. O quadro do meio do vídeo vai
 * para o servidor, que confere o rosto e cria o avatar na Anam.
 */

export interface OutfitView {
  id: string;
  name: string;
  imageUrl: string;
}

const CAPTURE_MS = 5000;

export function OutfitPicker(props: {
  creatorId: string;
  mainImageUrl: string;
  outfits: OutfitView[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (outfits: OutfitView[]) => void;
  canCreate: boolean;
  disabled?: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dialog = useDialog();

  const remove = async (o: OutfitView) => {
    const ok = await dialog.confirm({
      title: `Apagar o visual "${o.name}"?`,
      message: "O avatar deste visual é apagado na Anam, com a foto. Não dá para desfazer.",
      confirmLabel: "Apagar o visual",
      tone: "danger",
    });
    if (!ok) return;
    setDeleting(o.id);
    setError(null);
    try {
      const res = await fetch(`/api/creators/${props.creatorId}/outfits?outfitId=${encodeURIComponent(o.id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      props.onChange(props.outfits.filter((x) => x.id !== o.id));
      if (props.selected === o.id) props.onSelect(null);
    } catch {
      setError("Não deu para apagar agora. Tente de novo.");
    } finally {
      setDeleting(null);
    }
  };

  const card = (on: boolean) =>
    `group relative w-20 shrink-0 overflow-hidden rounded-2xl ring-2 ${on ? "ring-brand-2" : "ring-transparent hover:ring-black/10"}`;

  return (
    <div className="space-y-2">
      <span className="text-sm font-semibold">Visual (roupa)</span>
      <div className="flex gap-2 overflow-x-auto pb-1">
        <button type="button" disabled={props.disabled} onClick={() => props.onSelect(null)} className={card(props.selected === null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
          <img src={props.mainImageUrl} alt="" className="aspect-[3/4] w-full object-cover" />
          <span className="block truncate px-1 py-1 text-[11px]">Principal</span>
        </button>
        {props.outfits.map((o) => (
          <div key={o.id} className={card(props.selected === o.id)}>
            <button type="button" disabled={props.disabled} onClick={() => props.onSelect(o.id)} className="block w-full text-left">
              {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
              <img src={o.imageUrl} alt="" className="aspect-[3/4] w-full object-cover" />
              <span className="block truncate px-1 py-1 text-[11px]">{o.name}</span>
            </button>
            <button
              type="button"
              onClick={() => void remove(o)}
              disabled={props.disabled || deleting === o.id}
              aria-label={`Apagar o visual ${o.name}`}
              className="absolute right-1 top-1 hidden size-6 place-items-center rounded-full bg-black/60 text-xs text-white group-hover:grid"
            >
              ✕
            </button>
          </div>
        ))}
        {props.canCreate && (
          <button
            type="button"
            disabled={props.disabled}
            onClick={() => setCreating(true)}
            className="grid aspect-[3/4] w-20 shrink-0 place-items-center rounded-2xl border-2 border-dashed border-black/15 text-center text-xs text-stone-500 hover:bg-stone-50"
          >
            + Novo visual
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
      {dialog.element}
      {creating && (
        <OutfitCapture
          creatorId={props.creatorId}
          onCancel={() => setCreating(false)}
          onCreated={(o) => {
            props.onChange([o, ...props.outfits]);
            props.onSelect(o.id);
            setCreating(false);
          }}
        />
      )}
    </div>
  );
}

function OutfitCapture(props: { creatorId: string; onCancel: () => void; onCreated: (o: OutfitView) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [name, setName] = useState("");
  const [phase, setPhase] = useState<"camera" | "recording" | "review" | "sending">("camera");
  const [left, setLeft] = useState(0);
  const [frame, setFrame] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    navigator.mediaDevices
      .getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 960 }, facingMode: "user" }, audio: false })
      .then((s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        streamRef.current = s;
        if (videoRef.current) videoRef.current.srcObject = s;
      })
      .catch(() => setError("A câmera não foi liberada. Libere a câmera para este site e tente de novo."));
    return () => {
      stopped = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => () => {
    if (frame) URL.revokeObjectURL(frame.url);
  }, [frame]);

  /** Grava 5 s e guarda o quadro do meio (a pessoa já parada e de frente). */
  const record = async () => {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    setError(null);
    setPhase("recording");
    const t0 = performance.now();
    let picked: Blob | null = null;
    await new Promise<void>((resolve) => {
      const tick = async () => {
        const elapsed = performance.now() - t0;
        setLeft(Math.ceil((CAPTURE_MS - elapsed) / 1000));
        if (!picked && elapsed >= CAPTURE_MS / 2) {
          const c = document.createElement("canvas");
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          c.getContext("2d")!.drawImage(v, 0, 0);
          picked = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.9));
        }
        if (elapsed >= CAPTURE_MS) resolve();
        else setTimeout(() => void tick(), 200);
      };
      void tick();
    });
    if (!picked) {
      setError("Não deu para pegar a imagem. Tente de novo.");
      setPhase("camera");
      return;
    }
    setFrame({ blob: picked, url: URL.createObjectURL(picked) });
    setPhase("review");
  };

  const send = async () => {
    if (!frame) return;
    setPhase("sending");
    setError(null);
    const form = new FormData();
    form.set("frame", frame.blob, "quadro.jpg");
    form.set("name", name.trim() || "Visual novo");
    try {
      const res = await fetch(`/api/creators/${props.creatorId}/outfits`, { method: "POST", body: form });
      const data = (await res.json().catch(() => ({}))) as { outfit?: OutfitView; error?: string };
      if (!res.ok || !data.outfit) throw new Error(data.error ?? "Não deu para criar o visual.");
      props.onCreated(data.outfit);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu para criar o visual.");
      setPhase("review");
    }
  };

  return (
    <div className="space-y-3 rounded-2xl bg-stone-50 p-3 ring-1 ring-black/5">
      <p className="text-sm font-semibold">Novo visual</p>
      <p className="text-xs text-stone-600">
        Vista a roupa, fique de frente, com boa luz e só você no quadro. Gravamos 5 segundos e usamos uma imagem do meio.
        Conferimos que o rosto é o mesmo do seu vídeo de consentimento.
      </p>
      <div className="relative mx-auto aspect-[3/4] w-48 overflow-hidden rounded-2xl bg-ink">
        <video ref={videoRef} autoPlay playsInline muted className="size-full -scale-x-100 object-cover" />
        {(phase === "review" || phase === "sending") && frame && (
          // eslint-disable-next-line @next/next/no-img-element -- imagem local do quadro gravado
          <img src={frame.url} alt="Imagem escolhida" className="absolute inset-0 size-full -scale-x-100 object-cover" />
        )}
        {phase === "recording" && (
          <span className="absolute left-2 top-2 rounded-full bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white">● {left}s</span>
        )}
      </div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={40}
        placeholder="Nome do visual (ex.: Blazer preto)"
        className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm"
      />
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {phase === "camera" && (
          <button type="button" onClick={() => void record()} className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white">
            ● Gravar 5 segundos
          </button>
        )}
        {phase === "review" && (
          <>
            <button type="button" onClick={() => void send()} className="rounded-full bg-brand-2 px-4 py-2 text-sm font-semibold text-white">
              Criar o visual
            </button>
            <button type="button" onClick={() => setPhase("camera")} className="rounded-full bg-white px-4 py-2 text-sm ring-1 ring-black/10">
              Gravar de novo
            </button>
          </>
        )}
        {phase === "sending" && <span className="text-sm text-stone-600">Conferindo o rosto e criando o avatar (até 1 minuto)…</span>}
        {phase !== "sending" && (
          <button type="button" onClick={props.onCancel} className="rounded-full px-4 py-2 text-sm text-stone-600">
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}
