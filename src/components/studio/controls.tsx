"use client";

import type { BubbleShape, BubbleSize, Corner } from "@/lib/presentation";
import {
  BACKGROUND_COLORS,
  BACKGROUND_GRADIENTS,
  BACKGROUND_IMAGES,
  backgroundImageUrl,
  isHexColor,
  type AvatarBackground,
  type StudioLayout,
} from "@/lib/studio";

/** Controles de layout do avatar, iguais na gravação e na edição. */

const CORNERS: { value: Corner; label: string }[] = [
  { value: "top-left", label: "↖" },
  { value: "top-right", label: "↗" },
  { value: "bottom-left", label: "↙" },
  { value: "bottom-right", label: "↘" },
];
const SIZES: { value: BubbleSize; label: string }[] = [
  { value: "S", label: "Pequeno" },
  { value: "M", label: "Médio" },
  { value: "L", label: "Grande" },
];
const SHAPES: { value: BubbleShape; label: string }[] = [
  { value: "rect", label: "Retângulo" },
  { value: "circle", label: "Círculo" },
];

function pill(on: boolean) {
  return `rounded-full px-3 py-1 text-xs ring-1 ${on ? "bg-ink text-white ring-ink" : "bg-white ring-black/10 hover:bg-stone-50"}`;
}

export function Choice<T extends string>(props: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-semibold">{props.label}</span>
      <div className="flex flex-wrap gap-1">
        {props.options.map((o) => (
          <button key={o.value} type="button" onClick={() => props.onChange(o.value)} aria-pressed={props.value === o.value} className={pill(props.value === o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function LayoutControls({ layout, onChange }: { layout: StudioLayout; onChange: (l: StudioLayout) => void }) {
  const set = (patch: Partial<StudioLayout>) => onChange({ ...layout, ...patch });
  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={layout.showAvatar} onChange={(e) => set({ showAvatar: e.target.checked })} />
        Mostrar o avatar no vídeo
      </label>
      <div className="flex flex-wrap gap-4">
        <div className="space-y-1.5">
          <span className="text-sm font-semibold">Posição</span>
          <div className="grid w-24 grid-cols-2 gap-1">
            {CORNERS.map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => set({ corner: c.value })}
                aria-pressed={layout.corner === c.value}
                aria-label={`Canto ${c.label}`}
                className={`rounded-lg py-1 text-sm ring-1 ${layout.corner === c.value ? "bg-ink text-white ring-ink" : "bg-white ring-black/10"}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
        <Choice label="Tamanho" value={layout.size} options={SIZES} onChange={(size) => set({ size })} />
        <Choice label="Formato" value={layout.shape} options={SHAPES} onChange={(shape) => set({ shape })} />
      </div>
      <BackgroundPicker value={layout.background} onChange={(background) => set({ background })} />
    </div>
  );
}

export function BackgroundPicker({ value, onChange }: { value: AvatarBackground; onChange: (b: AvatarBackground) => void }) {
  const swatch = "size-8 shrink-0 rounded-full ring-1 ring-black/10";
  const selected = (on: boolean) => (on ? "outline outline-2 outline-offset-2 outline-brand-2" : "");
  const onFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    // Fica só neste navegador (URL local): a imagem não vai para o servidor.
    onChange({ kind: "image", url: URL.createObjectURL(file) });
  };
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-semibold">Fundo do avatar</span>
      <div className="grid grid-cols-4 gap-1.5">
        {BACKGROUND_IMAGES.map((b) => {
          const url = backgroundImageUrl(b.id);
          const on = value.kind === "image" && value.url === url;
          return (
            <button
              key={b.id}
              type="button"
              onClick={() => onChange({ kind: "image", url })}
              aria-pressed={on}
              title={b.label}
              className={`group relative aspect-[4/3] overflow-hidden rounded-xl ring-1 ring-black/10 ${selected(on)}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- miniatura estática */}
              <img src={backgroundImageUrl(b.id, true)} alt="" loading="lazy" className="size-full object-cover" />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-1 pb-0.5 pt-3 text-left text-[10px] font-medium text-white">
                {b.label}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onChange({ kind: "original" })} className={`${pill(value.kind === "original")}`}>
          Original
        </button>
        <button type="button" onClick={() => onChange({ kind: "blur" })} className={`${pill(value.kind === "blur")}`}>
          Desfocado
        </button>
        {BACKGROUND_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Cor ${c}`}
            onClick={() => onChange({ kind: "color", color: c })}
            className={`${swatch} ${selected(value.kind === "color" && value.color === c)}`}
            style={{ background: c }}
          />
        ))}
        {BACKGROUND_GRADIENTS.map((g) => (
          <button
            key={g.id}
            type="button"
            aria-label={`Fundo ${g.label}`}
            title={g.label}
            onClick={() => onChange({ kind: "gradient", id: g.id })}
            className={`${swatch} ${selected(value.kind === "gradient" && value.id === g.id)}`}
            style={{ background: `linear-gradient(135deg, ${g.stops[0]}, ${g.stops[1]})` }}
          />
        ))}
        <label className={`${swatch} grid cursor-pointer place-items-center bg-white text-xs ${selected(value.kind === "color" && !BACKGROUND_COLORS.includes(value.color as never))}`} title="Outra cor">
          🎨
          <input
            type="color"
            className="sr-only"
            value={value.kind === "color" && isHexColor(value.color) ? value.color : "#ffffff"}
            onChange={(e) => onChange({ kind: "color", color: e.target.value })}
          />
        </label>
        <label className={`${pill(value.kind === "image" && value.url.startsWith("blob:"))} cursor-pointer`}>
          Minha imagem…
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
      </div>
      {value.kind !== "original" && (
        <p className="text-xs text-muted">O fundo é trocado no seu navegador: a pessoa é recortada a cada quadro.</p>
      )}
    </div>
  );
}
