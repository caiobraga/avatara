"use client";

import { useActionState, useState } from "react";
import type { FormState } from "@/app/actions";
import { FormError, submitWith } from "@/components/client";
import { buttonClass, ChoiceCard, Field, hintClass, inputClass, labelClass, textareaClass } from "@/components/kit";

export interface EditProviderOption {
  id: string;
  label: string;
  description: string;
  /** Preço por minuto já formatado, em reais. */
  perMinute: string;
}

/**
 * "Editar pedido", antes do pagamento: o produto, o preço, o link e o tipo de
 * vídeo (só entre os do mesmo formato). Salvar faz um roteiro novo e, se o valor
 * mudar, um Pix novo. O servidor valida tudo de novo (src/app/pedidos/actions.ts).
 */
export function OrderEditPanel({
  action,
  initial,
  providers,
  fullBody,
}: {
  action: (prev: FormState, data: FormData) => Promise<FormState>;
  initial: { productName: string; productDetails: string; productPrice: string; productUrl: string; provider: string };
  providers: EditProviderOption[];
  /** Corpo inteiro: a foto do produto mandada no pedido continua a mesma. */
  fullBody: boolean;
}) {
  const [state, formAction, pending] = useActionState<FormState, FormData>(action, null);
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={buttonClass("secondary", "sm")}>
        Editar pedido
      </button>
    );
  }

  return (
    <form
      action={formAction}
      onSubmit={submitWith(formAction)}
      className="space-y-4 rounded-3xl bg-white p-4 ring-1 ring-black/5 sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold tracking-tight text-ink">Editar pedido</h3>
        <button type="button" onClick={() => setOpen(false)} className={buttonClass("ghost", "sm", "-mr-2")}>
          Fechar
        </button>
      </div>
      <Field label="Produto" htmlFor="edit-productName">
        <input
          id="edit-productName"
          name="productName"
          required
          minLength={2}
          maxLength={120}
          defaultValue={initial.productName}
          className={inputClass}
        />
      </Field>
      <Field label="Detalhes do produto" htmlFor="edit-productDetails" hint="Pelo menos uma frase. A IA só fala o que estiver aqui.">
        <textarea
          id="edit-productDetails"
          name="productDetails"
          required
          minLength={20}
          maxLength={3000}
          rows={4}
          defaultValue={initial.productDetails}
          className={textareaClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Preço do produto" htmlFor="edit-productPrice" optional>
          <input
            id="edit-productPrice"
            name="productPrice"
            inputMode="decimal"
            placeholder="49,90"
            defaultValue={initial.productPrice}
            className={`${inputClass} tabular-nums`}
          />
        </Field>
        <Field label="Link" htmlFor="edit-productUrl" optional>
          <input
            id="edit-productUrl"
            name="productUrl"
            type="url"
            placeholder="https://"
            defaultValue={initial.productUrl}
            className={inputClass}
          />
        </Field>
      </div>
      {providers.length > 1 ? (
        <fieldset className="grid gap-2">
          <legend className={`mb-1.5 ${labelClass}`}>Tipo de vídeo</legend>
          {providers.map((p) => (
            <ChoiceCard
              key={p.id}
              control={<input type="radio" name="provider" value={p.id} defaultChecked={p.id === initial.provider} />}
              title={p.label}
              aside={`${p.perMinute}/min`}
              description={p.description}
            />
          ))}
        </fieldset>
      ) : (
        <input type="hidden" name="provider" value={initial.provider} />
      )}
      {fullBody && (
        <p className={hintClass}>A foto do produto continua a mesma. Para outro produto, cancele e faça um pedido novo.</p>
      )}
      <p className={hintClass}>
        Salvar escreve um roteiro novo e recalcula o preço. Se o valor mudar, o Pix muda: não pague o anterior.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass("primary", "md")}>
          {pending ? "Escrevendo o roteiro…" : "Salvar"}
        </button>
        <FormError message={state?.error} />
        {state?.ok && (
          <span role="status" className="text-sm font-medium text-emerald-700">
            {state.ok}
          </span>
        )}
      </div>
    </form>
  );
}
