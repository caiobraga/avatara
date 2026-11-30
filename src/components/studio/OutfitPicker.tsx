"use client";

import { useState } from "react";
import { useDialog } from "@/components/dialog";
import { ACCESSORIES, OUTFIT_PRESETS, outfitRefusal } from "@/lib/outfit-presets";

/**
 * Visuais do avatar: o principal (do vídeo de consentimento) e os criados depois.
 * Um visual novo nasce de uma roupa gerada por IA na foto do consentimento: a
 * pessoa escolhe uma de 3 opções e o servidor cria o avatar na Anam (lib/outfits.ts).
 */

export interface OutfitView {
  id: string;
  name: string;
  imageUrl: string;
}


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
          mainImageUrl={props.mainImageUrl}
          outfits={props.outfits}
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

interface CreatorProps {
  creatorId: string;
  mainImageUrl: string;
  outfits: OutfitView[];
  onCancel: () => void;
  onCreated: (o: OutfitView) => void;
}

function OutfitCreator(props: CreatorProps) {
  return (
    <div className="space-y-3 rounded-2xl bg-stone-50 p-3 ring-1 ring-black/5">
      <p className="text-sm font-semibold">✦ Novo visual com IA</p>
      <AiOutfit {...props} />
    </div>
  );
}

interface Draft {
  id: string;
  dataUrl: string;
}

/**
 * Escolhe ou descreve a roupa e os acessórios para tirar; a IA muda só isso na
 * foto de base (o consentimento ou um visual já criado) e mostra 3 opções.
 */
function AiOutfit(props: CreatorProps) {
  const [baseId, setBaseId] = useState<string | null>(null);
  const [remove, setRemove] = useState<string[]>([]);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phase, setPhase] = useState<"choose" | "generating" | "pick" | "sending">("choose");
  const [error, setError] = useState<string | null>(null);

  const preset = OUTFIT_PRESETS.find((p) => p.id === presetId);
  const typed = description.trim();
  const canGenerate = Boolean(preset) || (typed ? !outfitRefusal(typed) : remove.length > 0);
  /** Nome sugerido: "Blazer preto, sem fones de ouvido". */
  const suggestedName = () => {
    const base = props.outfits.find((o) => o.id === baseId)?.name;
    const clothes = preset?.label ?? (typed ? typed.slice(0, 30) : base);
    const without = ACCESSORIES.filter((a) => remove.includes(a.id)).map((a) => a.label.toLowerCase());
    return [clothes, without.length ? `sem ${without.join(" e ")}` : ""].filter(Boolean).join(", ").slice(0, 40) || "Visual novo";
  };

  const generate = async () => {
    const refused = preset || !typed ? null : outfitRefusal(typed);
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
        body: JSON.stringify({
          ...(preset ? { presetId: preset.id } : typed ? { description: typed } : {}),
          remove,
          baseOutfitId: baseId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { drafts?: Draft[]; error?: string };
      if (!res.ok || !data.drafts?.length) throw new Error(data.error ?? "A IA não conseguiu gerar agora.");
      setDrafts(data.drafts);
      setChosen(data.drafts[0].id);
      setName(suggestedName());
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
        Troque a roupa, tire acessórios, ou os dois. A IA muda só isso na foto e mostra 3 opções. Escolha a que ficou mais
        parecida com você.
      </p>
      {props.outfits.length > 0 && (
        <div className="space-y-1">
          <span className="text-xs font-semibold">Partir de</span>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {[{ id: null, name: "Principal", imageUrl: props.mainImageUrl }, ...props.outfits].map((o) => (
              <button
                key={o.id ?? "principal"}
                type="button"
                disabled={busy}
                onClick={() => setBaseId(o.id)}
                aria-pressed={baseId === o.id}
                className={`w-14 shrink-0 overflow-hidden rounded-xl ring-2 disabled:opacity-50 ${baseId === o.id ? "ring-brand-2" : "ring-transparent hover:ring-black/10"}`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                <img src={o.imageUrl} alt="" className="aspect-[3/4] w-full object-cover" />
                <span className="block truncate px-0.5 text-[10px]">{o.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="space-y-1">
        <span className="text-xs font-semibold">Tirar acessórios</span>
        <div className="flex flex-wrap gap-1.5">
          {ACCESSORIES.map((a) => {
            const on = remove.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                disabled={busy}
                onClick={() => setRemove((r) => (on ? r.filter((x) => x !== a.id) : [...r, a.id]))}
                aria-pressed={on}
                className={`rounded-full px-2.5 py-1 text-xs ring-1 disabled:opacity-50 ${on ? "bg-ink text-white ring-ink" : "bg-white ring-black/10 hover:bg-stone-100"}`}
              >
                {on ? "✓ " : ""}
                {a.label}
              </button>
            );
          })}
        </div>
      </div>
      <span className="block text-xs font-semibold">Roupa {remove.length ? "(opcional: sem escolher, fica a mesma)" : ""}</span>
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
            {phase === "sending" ? "Criando o avatar (até 1 minuto)…" : "Usar esta opção"}
          </button>
        </div>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
