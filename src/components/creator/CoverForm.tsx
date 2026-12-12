"use client";

/**
 * "Imagem de capa" no Perfil: a foto que aparece no topo da página pública do
 * avatar (lib/cover.ts). Escolher a foto já envia; "Tirar a capa" volta para o
 * retrato do avatar.
 */
import { useActionState, useRef } from "react";
import { removeCoverAction, setCoverAction, type FormState } from "@/app/actions";
import { ActionButton, FormError } from "@/components/client";
import { buttonClass, hintClass } from "@/components/kit";

export function CoverForm({ creatorId, coverUrl, portraitUrl }: { creatorId: string; coverUrl: string | null; portraitUrl: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(setCoverAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <div className="grid gap-4 sm:grid-cols-[160px_minmax(0,1fr)] sm:items-start">
      {/* eslint-disable-next-line @next/next/no-img-element -- capa ou retrato no R2 */}
      <img
        src={coverUrl ?? portraitUrl}
        alt={coverUrl ? "Capa atual" : "Sem capa: a página mostra o retrato"}
        className="aspect-[3/4] w-40 rounded-2xl object-cover ring-1 ring-black/5"
      />
      <div className="grid gap-3">
        <form ref={formRef} action={action} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="creatorId" value={creatorId} />
          <label className={`${buttonClass("primary", "sm")} cursor-pointer ${pending ? "pointer-events-none opacity-60" : ""}`}>
            {pending ? "Enviando…" : coverUrl ? "Trocar a capa" : "Escolher uma capa"}
            <input
              type="file"
              name="image"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              onChange={() => formRef.current?.requestSubmit()}
            />
          </label>
          {coverUrl && <ActionButton action={removeCoverAction.bind(null, creatorId)} label="Tirar a capa" />}
        </form>
        <FormError message={state?.error} />
        {state?.ok && <p className="text-sm text-emerald-700">{state.ok}</p>}
        <p className={hintClass}>
          Aparece no topo da sua página pública, no lugar do retrato. Foto em pé (3:4) fica melhor; JPEG, PNG ou WebP até 8 MB.
          O rosto do avatar não muda.
        </p>
      </div>
    </div>
  );
}
