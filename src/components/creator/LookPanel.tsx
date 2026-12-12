"use client";

/**
 * "Visual do avatar": o criador escolhe um fundo e uma roupa prontos, vê a
 * prévia (a foto editada pela fal, lib/look.ts) ao lado do visual de agora e,
 * se gostar, usa: o avatar vira esse visual na vitrine, na live e nos vídeos.
 * Enquanto a prévia é feita, a página se atualiza sozinha.
 */
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { applyLookAction, discardLookAction, startLookAction, type FormState } from "@/app/actions";
import { ActionButton, FormError, submitWith } from "@/components/client";
import { buttonClass, hintClass, labelClass } from "@/components/kit";

export interface LookOption {
  id: string;
  label: string;
}

function Choices({ name, legend, options }: { name: string; legend: string; options: LookOption[] }) {
  return (
    <fieldset className="grid gap-2">
      <legend className={`mb-1 ${labelClass}`}>{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o, i) => (
          <label key={o.id} className="cursor-pointer">
            <input type="radio" name={name} value={o.id} defaultChecked={i === 0} className="peer sr-only" />
            <span className="inline-flex h-9 items-center rounded-full bg-white px-4 text-sm font-medium text-ink ring-1 ring-black/10 transition peer-checked:bg-ink peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-brand-2">
              {o.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function LookPanel({
  creatorId,
  currentUrl,
  previewUrl,
  pending,
  blocked,
  notice,
  backgrounds,
  outfits,
}: {
  creatorId: string;
  /** A foto do avatar de agora. */
  currentUrl: string;
  /** A prévia pronta, esperando aprovação; null sem prévia. */
  previewUrl: string | null;
  /** A prévia está sendo feita na fal. */
  pending: boolean;
  /** Por que não dá para trocar o visual aqui (sem a chave da fal, por exemplo); null quando dá. */
  blocked: string | null;
  /** O que a última conferência disse (ex.: a prévia não saiu). */
  notice: string | null;
  backgrounds: LookOption[];
  outfits: LookOption[];
}) {
  const router = useRouter();
  const [state, action, busy] = useActionState<FormState, FormData>(startLookAction, null);
  // A ação já atualiza a página: com a prévia na fila, `pending` chega true na mesma resposta.
  const waiting = pending;
  // A prévia leva uns segundos na fal: a página confere de novo a cada 4 s.
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [waiting, router]);

  if (blocked) return <p className={hintClass}>{blocked}</p>;

  return (
    <div className="grid gap-5">
      {(previewUrl || waiting) && (
        <div className="grid grid-cols-2 gap-3">
          <figure className="grid gap-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element -- foto do avatar no R2 */}
            <img src={currentUrl} alt="Visual de agora" className="aspect-square w-full rounded-2xl object-cover ring-1 ring-black/5" />
            <figcaption className="text-center text-xs text-muted">Agora</figcaption>
          </figure>
          <figure className="grid gap-1.5">
            {previewUrl && !waiting ? (
              // eslint-disable-next-line @next/next/no-img-element -- prévia no R2
              <img src={previewUrl} alt="Prévia do visual novo" className="aspect-square w-full rounded-2xl object-cover ring-1 ring-black/5" />
            ) : (
              <div className="grid aspect-square w-full animate-pulse place-items-center rounded-2xl bg-black/[0.04] text-xs text-muted">
                Fazendo a prévia…
              </div>
            )}
            <figcaption className="text-center text-xs text-muted">Visual novo</figcaption>
          </figure>
        </div>
      )}

      {previewUrl && !waiting && (
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton action={applyLookAction.bind(null, creatorId)} label="Usar este visual" variant="primary" />
          <ActionButton action={discardLookAction.bind(null, creatorId)} label="Descartar" />
          <p className={`w-full ${hintClass}`}>
            Ao usar, o avatar é refeito com esta foto (leva até 1 minuto) e mantém a sua voz. Confira se o rosto é você.
          </p>
        </div>
      )}

      <form action={action} onSubmit={submitWith(action)} className="grid gap-4">
        <input type="hidden" name="creatorId" value={creatorId} />
        <Choices name="background" legend="Fundo" options={backgrounds} />
        <Choices name="outfit" legend="Roupa" options={outfits} />
        <div className="flex flex-wrap items-center gap-3">
          <button disabled={busy || waiting} aria-busy={busy} className={buttonClass(previewUrl ? "ghost" : "primary", "sm")}>
            {busy ? "Enviando…" : waiting ? "Fazendo a prévia…" : previewUrl ? "Gerar outra prévia" : "Gerar a prévia"}
          </button>
          <FormError message={state?.error ?? notice ?? undefined} />
        </div>
        <p className={hintClass}>A IA muda só o fundo e a roupa; o rosto fica o seu. Nada muda até você tocar em “Usar este visual”.</p>
      </form>
    </div>
  );
}
