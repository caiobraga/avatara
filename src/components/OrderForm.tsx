"use client";

import { useActionState, useId, useState } from "react";
import { createOrderAction, type FormState } from "@/app/actions";
import { FormError, submitWith } from "@/components/client";
import {
  Badge,
  buttonClass,
  ChoiceCard,
  Field,
  fileInputClass,
  hintClass,
  inputClass,
  labelClass,
  selectClass,
  textareaClass,
} from "@/components/kit";
import type { AvatarProvider, Marketplace } from "@/db/schema";
import type { OrderPrefill } from "@/lib/company";
import { firstName } from "@/lib/names";
import type { ProviderChoice } from "@/lib/providers";

/** O Record tipado obriga a dar um rótulo a cada marketplace novo do schema. */
export const MARKETPLACE_OPTIONS: Record<Marketplace, string> = {
  tiktok_shop: "TikTok Shop",
  shopee: "Shopee",
  mercado_livre: "Mercado Livre",
  amazon: "Amazon",
  outro: "Outra loja",
};

/** Classe dos campos de texto, a mesma do kit (inputClass); fica exportada para quem já a usa. */
export const field = inputClass;

export function OrderForm({
  creatorId,
  creatorName,
  selfUse = false,
  providers,
  initial,
}: {
  creatorId: string;
  creatorName: string;
  /** Uso próprio: o criador pede o vídeo e paga só o minuto de plataforma. */
  selfUse?: boolean;
  /**
   * Os provedores que o avatar oferece e que estão prontos, na ordem do criador
   * (o primeiro é o padrão), com o preço do minuto para quem pede, já formatado.
   */
  providers: ProviderChoice[];
  /** Começo do formulário: do catálogo da empresa ou de um pedido antigo (lib/company.ts). */
  initial?: OrderPrefill;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createOrderAction, null);
  const [providerId, setProviderId] = useState<AvatarProvider | undefined>(providers[0]?.id);
  const [newImage, setNewImage] = useState(false);
  const first = firstName(creatorName);
  const chosen = providers.find((p) => p.id === providerId) ?? providers[0];
  const price = chosen?.minutePrice ?? "";
  const fullBody = Boolean(chosen?.fullBody);
  const storedImage = Boolean(initial?.hasProductImage);
  const source = initial?.source;
  const id = useId();
  return (
    <form
      // O onSubmit evita o reset; o action é só para o envio antes da hidratação (ver submitWith).
      action={action}
      onSubmit={submitWith(action)}
      className="grid gap-x-4 gap-y-5 sm:grid-cols-2"
    >
      <input type="hidden" name="creatorId" value={creatorId} />
      {source && "companyProductId" in source && (
        <input type="hidden" name="companyProductId" value={source.companyProductId} />
      )}
      {source && "fromOrderId" in source && <input type="hidden" name="fromOrderId" value={source.fromOrderId} />}
      {providers.length > 1 ? (
        // Um cartão por linha: os preços ficam alinhados na mesma coluna, em qualquer largura.
        <fieldset className="grid gap-3 sm:col-span-2">
          <legend className={`mb-2 ${labelClass}`}>Tipo de vídeo</legend>
          {providers.map((p, i) => (
            <ChoiceCard
              key={p.id}
              control={
                <input
                  type="radio"
                  name="provider"
                  value={p.id}
                  checked={p.id === chosen?.id}
                  onChange={() => setProviderId(p.id)}
                />
              }
              title={p.label}
              badge={i === 0 ? <Badge tone="brand">Padrão</Badge> : undefined}
              aside={`${p.minutePrice}/min`}
              description={p.description}
              note={p.fullBody ? "Pede uma foto do produto." : undefined}
            />
          ))}
        </fieldset>
      ) : (
        chosen && <input type="hidden" name="provider" value={chosen.id} />
      )}
      {selfUse ? (
        <>
          <input type="hidden" name="selfUse" value="1" />
          <input type="hidden" name="sellerName" value={creatorName} />
        </>
      ) : (
        <Field label="Seu nome ou loja" htmlFor={`${id}-seller`}>
          <input
            id={`${id}-seller`}
            name="sellerName"
            required
            defaultValue={initial?.sellerName}
            className={inputClass}
            placeholder="Ex.: Loja da Bia"
          />
        </Field>
      )}
      <Field label="Onde o produto é vendido" htmlFor={`${id}-marketplace`} className={selfUse ? "sm:col-span-2" : ""}>
        <select
          id={`${id}-marketplace`}
          name="marketplace"
          className={selectClass}
          defaultValue={initial?.marketplace ?? "tiktok_shop"}
        >
          {Object.entries(MARKETPLACE_OPTIONS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Produto" htmlFor={`${id}-product`} className="sm:col-span-2">
        <input
          id={`${id}-product`}
          name="productName"
          required
          maxLength={120}
          defaultValue={initial?.productName}
          className={inputClass}
          placeholder="Ex.: Sérum de vitamina C 30 ml"
        />
      </Field>
      <Field label="Preço do produto" htmlFor={`${id}-price`} optional>
        <input
          id={`${id}-price`}
          name="productPrice"
          inputMode="decimal"
          defaultValue={initial?.productPrice}
          className={`${inputClass} tabular-nums`}
          placeholder="R$ 59,90"
        />
      </Field>
      <Field label="Link do anúncio" htmlFor={`${id}-url`} optional>
        <input
          id={`${id}-url`}
          name="productUrl"
          type="url"
          defaultValue={initial?.productUrl}
          className={inputClass}
          placeholder="https://shopee.com.br/..."
        />
      </Field>
      {fullBody && storedImage && !newImage && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-3 text-sm text-ink ring-1 ring-black/10 sm:col-span-2">
          <span className="mr-auto">Usar a foto guardada do produto.</span>
          <button type="button" onClick={() => setNewImage(true)} className={buttonClass("secondary", "sm")}>
            Mandar outra foto
          </button>
        </div>
      )}
      {fullBody && (!storedImage || newImage) && (
        <Field
          label="Foto do produto"
          htmlFor={`${id}-image`}
          className="sm:col-span-2"
          hint={
            <>
              Só o produto, de frente, com fundo liso e boa luz (JPG, PNG ou WebP, até 8 MB). É assim que ele vai
              aparecer na mão de {first}.{storedImage && " Sem arquivo novo, usamos a foto guardada."}
            </>
          }
        >
          <input
            id={`${id}-image`}
            name="productImage"
            type="file"
            // Com a foto guardada, mandar outra é opcional: sem arquivo, vale a guardada.
            required={!storedImage}
            accept="image/jpeg,image/png,image/webp"
            className={fileInputClass}
          />
        </Field>
      )}
      <Field
        label="Conte sobre o produto"
        htmlFor={`${id}-details`}
        className="sm:col-span-2"
        hint="Para quem é, o que tem de bom, como usa, diferenciais, frete. A IA só usa o que você escrever aqui."
      >
        <textarea
          id={`${id}-details`}
          name="productDetails"
          required
          rows={4}
          minLength={20}
          maxLength={3000}
          defaultValue={initial?.productDetails}
          className={textareaClass}
          placeholder="Ex.: sérum leve, para pele oleosa, absorve rápido. Frete grátis acima de R$ 79."
        />
      </Field>
      <div className="grid gap-3 border-t border-black/5 pt-5 sm:col-span-2">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={pending || !chosen}
            aria-busy={pending}
            // Sem o buttonClass: o texto longo ("Escrevendo o roteiro no jeito de…") pode quebrar no celular.
            className="bg-brand inline-flex min-h-12 w-full items-center justify-center rounded-full px-7 py-3 text-center text-base font-semibold text-white shadow-[0_8px_24px_-10px_rgba(76,92,232,0.7)] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:pointer-events-none disabled:opacity-50 sm:w-auto"
          >
            {pending
              ? `Escrevendo o roteiro no jeito de ${first}…`
              : selfUse
                ? `Gerar roteiro e pagar ${price} por minuto`
                : "Gerar roteiro e ir para o pagamento"}
          </button>
          <FormError message={state?.error} />
        </div>
        <p className={hintClass}>
          <span className="font-semibold text-ink tabular-nums">{price}</span> por minuto de vídeo
          {selfUse ? " (só o minuto de plataforma)" : " (minuto de plataforma + licença do criador)"}. Um vídeo de 25 a
          45 segundos é 1 minuto: o preço final aparece com o roteiro, antes do Pix.
          {fullBody &&
            ` Até 1 minuto de fala. Depois do Pix, montamos uma foto de ${first} com o produto na mão; ${first} aprova a foto junto com o roteiro.`}
        </p>
      </div>
    </form>
  );
}
