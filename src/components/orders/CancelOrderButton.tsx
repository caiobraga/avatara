"use client";

import { useState, useTransition } from "react";
import type { FormState } from "@/app/actions";
import { buttonClass } from "@/components/kit";

/**
 * "Cancelar pedido" em dois passos: o primeiro clique pergunta, o segundo
 * cancela. O servidor confere o Pix antes: se ele já foi pago, nada é cancelado.
 */
export function CancelOrderButton({ action }: { action: () => Promise<FormState> }) {
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<FormState>(null);

  if (!asking) {
    return (
      <button
        type="button"
        onClick={() => {
          setResult(null);
          setAsking(true);
        }}
        className={buttonClass("danger", "sm")}
      >
        Cancelar pedido
      </button>
    );
  }

  return (
    <div role="group" aria-label="Confirmar cancelamento" className="space-y-3 rounded-2xl bg-red-50 p-4 text-sm leading-relaxed text-red-900 ring-1 ring-red-200">
      <p>
        Cancelar este pedido? O Pix deixa de valer para ele e nada é cobrado. Antes, conferimos se você já não pagou.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          onClick={() => start(async () => setResult(await action()))}
          className={buttonClass("primary", "sm", "bg-red-700 hover:bg-red-800")}
        >
          {pending ? "Conferindo o Pix…" : "Sim, cancelar"}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => setAsking(false)}
          className={buttonClass("secondary", "sm")}
        >
          Voltar
        </button>
        {result?.error && (
          <span role="alert" className="font-medium text-red-700">
            {result.error}
          </span>
        )}
      </div>
    </div>
  );
}
