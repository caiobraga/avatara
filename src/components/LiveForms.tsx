"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { addLiveProductAction, createLiveOrderAction, setLiveProductPhotoAction, type FormState } from "@/app/actions";
import { FormError, submitWith } from "@/components/client";
import { buttonClass, Field, fileInputClass, hintClass, inputClass, labelClass, selectClass, textareaClass } from "@/components/kit";
import { MARKETPLACE_OPTIONS } from "@/components/OrderForm";
import { firstName } from "@/lib/names";

export interface LiveOption {
  minutes: number;
  /** "30 minutos". */
  label: string;
  /** Total já formatado, em reais. */
  price: string;
}

/** Comprar um pacote de minutos ao vivo com o avatar (no site ou no TikTok LIVE). */
export function LiveOrderForm({
  creatorId,
  creatorName,
  options,
  selfUse = false,
}: {
  creatorId: string;
  creatorName: string;
  options: LiveOption[];
  selfUse?: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createLiveOrderAction, null);
  const [minutes, setMinutes] = useState(options[1]?.minutes ?? options[0]?.minutes ?? 30);
  const id = useId();
  return (
    <form action={action} onSubmit={submitWith(action)} className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
      <input type="hidden" name="creatorId" value={creatorId} />
      {selfUse ? (
        <>
          <input type="hidden" name="selfUse" value="1" />
          <input type="hidden" name="sellerName" value={creatorName} />
        </>
      ) : (
        <Field label="Seu nome ou loja" htmlFor={`${id}-seller`}>
          <input id={`${id}-seller`} name="sellerName" required className={inputClass} placeholder="Ex.: Loja da Bia" />
        </Field>
      )}
      <Field label="Onde os produtos são vendidos" htmlFor={`${id}-marketplace`} className={selfUse ? "sm:col-span-2" : ""}>
        <select id={`${id}-marketplace`} name="marketplace" className={selectClass} defaultValue="tiktok_shop">
          {Object.entries(MARKETPLACE_OPTIONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <fieldset className="grid gap-2 sm:col-span-2">
        <legend className={`mb-2 ${labelClass}`}>Minutos de live</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {options.map((o) => {
            const on = minutes === o.minutes;
            return (
              <label
                key={o.minutes}
                className={`grid cursor-pointer gap-1 rounded-2xl px-4 py-3 text-sm ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-2 has-[:focus-visible]:ring-offset-2 ${
                  on ? "bg-ink text-white ring-ink" : "bg-white text-ink ring-black/10 hover:ring-black/20"
                }`}
              >
                <input
                  type="radio"
                  name="minutes"
                  value={o.minutes}
                  checked={on}
                  onChange={() => setMinutes(o.minutes)}
                  className="sr-only"
                />
                <span className="whitespace-nowrap font-semibold">{o.label}</span>
                <span className={`whitespace-nowrap tabular-nums ${on ? "text-white/75" : "text-muted"}`}>{o.price}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <Field
        label="O que vai ser vendido na live"
        htmlFor={`${id}-details`}
        className="sm:col-span-2"
        hint="O criador lê isto para aprovar. Depois, você traz ou digita os produtos: o avatar só fala o que estiver neles."
      >
        <textarea
          id={`${id}-details`}
          name="productDetails"
          required
          rows={3}
          minLength={20}
          maxLength={3000}
          className={textareaClass}
          placeholder="A loja e o que vai ser vendido."
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3 border-t border-black/5 pt-5 sm:col-span-2">
        <button
          disabled={pending}
          aria-busy={pending}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-rose-600 px-7 py-3 text-center text-base font-semibold text-white shadow-[0_8px_24px_-10px_rgba(225,29,72,0.7)] transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:pointer-events-none disabled:opacity-50 sm:w-auto"
        >
          {pending ? "Criando a live…" : `Comprar os minutos com ${firstName(creatorName)}`}
        </button>
        <FormError message={state?.error} />
      </div>
    </form>
  );
}

/** Um produto digitado para a vitrine da live. */
export function LiveProductForm({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(addLiveProductAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  // Produto adicionado: o formulário volta vazio, para o próximo (e para não repetir o mesmo).
  useEffect(() => {
    if (state?.ok) formRef.current?.reset();
  }, [state]);
  return (
    <form ref={formRef} action={action} onSubmit={submitWith(action)} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9rem]">
      <input type="hidden" name="orderId" value={orderId} />
      <input name="name" required maxLength={120} className={inputClass} placeholder="Produto" aria-label="Produto" />
      <input name="price" inputMode="decimal" className={`${inputClass} tabular-nums`} placeholder="R$ 59,90" aria-label="Preço" />
      <textarea
        name="details"
        required
        rows={2}
        minLength={20}
        maxLength={1500}
        className={`${textareaClass} sm:col-span-2`}
        placeholder="Para quem é, o que tem de bom, como usa. O avatar só fala o que estiver aqui."
        aria-label="Sobre o produto"
      />
      <label className="grid gap-1.5 sm:col-span-2">
        <span className={labelClass}>Foto do produto (opcional)</span>
        <input name="image" type="file" accept="image/jpeg,image/png,image/webp" className={fileInputClass} />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button disabled={pending} aria-busy={pending} className={buttonClass("primary", "sm")}>
          {pending ? "Adicionando…" : "Adicionar à live"}
        </button>
        <FormError message={state?.error} />
        {state?.ok && (
          <span role="status" className="text-sm font-medium text-emerald-700">
            {state.ok}
          </span>
        )}
      </div>
      <p className={`sm:col-span-2 ${hintClass}`}>
        O preço e a foto são opcionais: sem preço, aparece “Preço no anúncio”; sem foto, um ícone. JPEG, PNG ou WebP até 8 MB.
      </p>
    </form>
  );
}

/** "Pôr foto" / "Trocar foto" de um produto da live: escolher o arquivo já envia. */
export function LiveProductPhotoButton({
  orderId,
  productId,
  hasPhoto,
}: {
  orderId: string;
  productId: string;
  hasPhoto: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(setLiveProductPhotoAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  return (
    <form ref={formRef} action={action} onSubmit={submitWith(action)} className="inline-flex flex-wrap items-center gap-2">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="productId" value={productId} />
      <label className={`${buttonClass("ghost", "sm")} cursor-pointer ${pending ? "pointer-events-none opacity-60" : ""}`}>
        {pending ? "Enviando…" : hasPhoto ? "Trocar foto" : "Pôr foto"}
        <input
          name="image"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          disabled={pending}
          onChange={(e) => {
            if (e.currentTarget.files?.length) formRef.current?.requestSubmit();
          }}
        />
      </label>
      <FormError message={state?.error} />
    </form>
  );
}
