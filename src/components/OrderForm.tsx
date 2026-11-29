"use client";

import { useActionState } from "react";
import { createOrderAction, type FormState } from "@/app/actions";

const field =
  "w-full rounded-xl border border-black/10 bg-stone-50 px-3 py-2.5 outline-none focus:border-brand-2 focus:bg-white";

export function OrderForm({
  creatorId,
  creatorName,
  selfUsePrice,
}: {
  creatorId: string;
  creatorName: string;
  /** Plano reduzido: o próprio criador pede o vídeo; vem o preço já formatado. */
  selfUsePrice?: string;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createOrderAction, null);
  const first = creatorName.split(" ")[0];
  return (
    <form action={action} className="grid gap-3 sm:grid-cols-2">
      <input type="hidden" name="creatorId" value={creatorId} />
      {selfUsePrice ? (
        <>
          <input type="hidden" name="selfUse" value="1" />
          <input type="hidden" name="sellerName" value={creatorName} />
        </>
      ) : (
        <label className="grid gap-1 text-sm">
          Seu nome ou loja
          <input name="sellerName" required className={field} placeholder="Ex.: Loja da Bia" />
        </label>
      )}
      <label className="grid gap-1 text-sm">
        E-mail
        <input name="sellerEmail" type="email" required className={field} placeholder="voce@loja.com" />
      </label>
      <label className="grid gap-1 text-sm">
        Onde o produto é vendido
        <select name="marketplace" className={field} defaultValue="tiktok_shop">
          <option value="tiktok_shop">TikTok Shop</option>
          <option value="shopee">Shopee</option>
          <option value="mercado_livre">Mercado Livre</option>
          <option value="amazon">Amazon</option>
          <option value="outro">Outra loja</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Preço do produto (opcional)
        <input name="productPrice" inputMode="decimal" className={field} placeholder="R$ 59,90" />
      </label>
      <label className="grid gap-1 text-sm sm:col-span-2">
        Produto
        <input name="productName" required maxLength={120} className={field} placeholder="Ex.: Sérum de vitamina C 30 ml" />
      </label>
      <label className="grid gap-1 text-sm sm:col-span-2">
        Link do anúncio (opcional)
        <input name="productUrl" type="url" className={field} placeholder="https://shopee.com.br/..." />
      </label>
      <label className="grid gap-1 text-sm sm:col-span-2">
        Conte sobre o produto
        <textarea
          name="productDetails"
          required
          rows={4}
          maxLength={3000}
          className={field}
          placeholder="Para quem é, o que tem de bom, como usa, diferenciais, frete. A IA só usa o que você escrever aqui."
        />
      </label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-full bg-brand px-6 py-3 font-semibold text-white disabled:opacity-50"
        >
          {pending
            ? `Escrevendo o roteiro no jeito de ${first}…`
            : selfUsePrice
              ? `Gerar roteiro e pagar ${selfUsePrice}`
              : "Gerar roteiro e ir para o pagamento"}
        </button>
        {state?.error && <span className="text-sm text-red-700">{state.error}</span>}
      </div>
    </form>
  );
}
