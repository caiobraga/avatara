"use client";

import { useEffect, useRef, useState } from "react";
import { useDialog } from "@/components/dialog";
import { OUTFIT_PRESETS, outfitRefusal } from "@/lib/outfit-presets";

/**
 * Visuais do avatar: o principal (do vídeo de consentimento) e os criados depois.
 * Um visual novo nasce de uma roupa gerada por IA (a pessoa escolhe uma de 3
 * opções) ou, se ela preferir, de 5 s gravados já com a roupa. O servidor confere
 * o rosto e cria o avatar na Anam (lib/outfits.ts).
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
        <OutfitCreator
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

function OutfitCreator(props: { creatorId: string; onCancel: () => void; onCreated: (o: OutfitView) => void }) {
  const [mode, setMode] = useState<"ai" | "camera">("ai");
  return (
    <div className="space-y-3 rounded-2xl bg-stone-50 p-3 ring-1 ring-black/5">
      <div className="space-y-2">
        <p className="text-sm font-semibold">Novo visual</p>
        <div className="grid grid-cols-2 gap-1 rounded-full bg-white p-0.5 text-xs ring-1 ring-black/10">
          {(
            [
              ["ai", "✦ Gerar com IA"],
              ["camera", "Gravar com a roupa"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={`rounded-full px-2.5 py-1 ${mode === m ? "bg-ink text-white" : "text-stone-600"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === "ai" ? <AiOutfit {...props} /> : <OutfitCapture {...props} />}
    </div>
  );
}

interface Draft {
  id: string;
  dataUrl: string;
}

/** Escolhe ou descreve a roupa; a IA troca só a roupa na foto do consentimento (3 opções). */
function AiOutfit(props: { creatorId: string; onCancel: () => void; onCreated: (o: OutfitView) => void }) {
  const [presetId, setPresetId] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phase, setPhase] = useState<"choose" | "generating" | "pick" | "sending">("choose");
  const [error, setError] = useState<string | null>(null);

  const preset = OUTFIT_PRESETS.find((p) => p.id === presetId);
  const canGenerate = Boolean(preset) || !outfitRefusal(description);

  const generate = async () => {
    const refused = preset ? null : outfitRefusal(description);
    if (refused) {
      setError(refused);
      return;
    }
    setError(null);
    setPhase("generating");
    setChosen(null);
    try {
      const res = await fetch(`/api/creators/${props.creatorId}/outfits/drafts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(preset ? { presetId: preset.id } : { description }),
      });
      const data = (await res.json().catch(() => ({}))) as { drafts?: Draft[]; error?: string };
      if (!res.ok || !data.drafts?.length) throw new Error(data.error ?? "A IA não conseguiu gerar agora.");
      setDrafts(data.drafts);
      setChosen(data.drafts[0].id);
      setName((n) => n || preset?.label || description.slice(0, 40));
      setPhase("pick");
    } catch (err) {
      setError(err instanceof Error ? err.message : "A IA não conseguiu gerar agora.");
      setPhase(drafts.length ? "pick" : "choose");
    }
  };

  const create = async () => {
    if (!chosen) return;
    setError(null);
    setPhase("sending");
    try {
      const res = await fetch(`/api/creators/${props.creatorId}/outfits`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId: chosen, name: name.trim() || "Visual novo" }),
      });
      const data = (await res.json().catch(() => ({}))) as { outfit?: OutfitView; error?: string };
      if (!res.ok || !data.outfit) throw new Error(data.error ?? "Não deu para criar o visual.");
      props.onCreated(data.outfit);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu para criar o visual.");
      setPhase("pick");
    }
  };

  const busy = phase === "generating" || phase === "sending";
  return (
    <div className="space-y-3">
      <p className="text-xs text-stone-600">
        Escolha ou descreva a roupa. A IA troca só a roupa na sua foto do vídeo de consentimento; o rosto continua o seu, e
        nós conferimos isso antes de criar o visual.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {OUTFIT_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={busy}
            onClick={() => {
              setPresetId(presetId === p.id ? null : p.id);
              setDescription("");
            }}
            aria-pressed={presetId === p.id}
            className={`rounded-full px-2.5 py-1 text-xs ring-1 disabled:opacity-50 ${presetId === p.id ? "bg-ink text-white ring-ink" : "bg-white ring-black/10 hover:bg-stone-100"}`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <input
        value={description}
        disabled={busy}
        onChange={(e) => {
          setDescription(e.target.value);
          if (e.target.value) setPresetId(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && canGenerate && !busy) void generate();
        }}
        maxLength={200}
        placeholder="Ou descreva: camisa polo verde-escura, jaqueta de couro…"
        className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm"
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void generate()}
          disabled={busy || !canGenerate}
          className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {phase === "generating" ? "Gerando 3 opções…" : drafts.length ? "Gerar outras" : "✦ Gerar 3 opções"}
        </button>
        {phase !== "sending" && (
          <button type="button" onClick={props.onCancel} className="rounded-full px-4 py-2 text-sm text-stone-600">
            Cancelar
          </button>
        )}
      </div>

      {phase === "generating" && (
        <div className="grid grid-cols-3 gap-2" aria-hidden>
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-[3/4] animate-pulse rounded-xl bg-stone-200" />
          ))}
        </div>
      )}
      {drafts.length > 0 && phase !== "generating" && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Opções geradas">
            {drafts.map((d, i) => (
              <button
                key={d.id}
                type="button"
                role="radio"
                aria-checked={chosen === d.id}
                aria-label={`Opção ${i + 1}`}
                disabled={busy}
                onClick={() => setChosen(d.id)}
                className={`overflow-hidden rounded-xl ring-2 ${chosen === d.id ? "ring-brand-2" : "ring-transparent hover:ring-black/10"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- imagem gerada (data URL) */}
                <img src={d.dataUrl} alt="" className="aspect-[3/4] w-full object-cover" />
              </button>
            ))}
          </div>
          <input
            value={name}
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="Nome do visual"
            className="w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => void create()}
            disabled={busy || !chosen}
            className="rounded-full bg-brand-2 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {phase === "sending" ? "Conferindo o rosto e criando o avatar (até 1 minuto)…" : "Usar esta opção"}
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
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
    <div className="space-y-3">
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
