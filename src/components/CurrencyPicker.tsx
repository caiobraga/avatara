"use client";

import { useOptimistic, useTransition } from "react";
import { setCurrencyAction } from "@/app/actions";
import { isCurrency, type Currency } from "@/lib/currency";

const LABEL: Record<Currency, string> = {
  BRL: "R$ BRL",
  USD: "US$ USD",
  EUR: "€ EUR",
  GBP: "£ GBP",
  MXN: "MX$ MXN",
  ARS: "AR$ ARS",
  COP: "CO$ COP",
  CLP: "CL$ CLP",
  PEN: "S/ PEN",
  UYU: "UY$ UYU",
  CAD: "CA$ CAD",
  JPY: "¥ JPY",
  CNY: "¥ CNY",
};

/**
 * Moeda detectada pelo país; a pessoa pode trocar. A escolha aparece na hora
 * (useOptimistic) e o select nunca fica disabled, para não perder o foco do teclado,
 * nem bloqueia uma nova escolha com outra pendente: o Next.js roda as Server Actions
 * uma após a outra, então a última escolha é a que fica no cookie.
 */
export function CurrencyPicker({ current, options }: { current: Currency; options: readonly Currency[] }) {
  const [pending, start] = useTransition();
  const [shown, setShown] = useOptimistic(current);
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">Moeda</span>
      <select
        value={shown}
        aria-busy={pending}
        onChange={(e) => {
          const next = e.target.value;
          if (!isCurrency(next) || !options.includes(next)) return;
          start(async () => {
            setShown(next);
            try {
              await setCurrencyAction(next);
            } catch {
              // Mantém a moeda atual; o useOptimistic volta sozinho ao fim da transição.
            }
          });
        }}
        className="cursor-pointer appearance-none rounded-full bg-transparent py-1.5 pl-3 pr-7 text-sm font-medium outline-none ring-1 ring-current/20 hover:ring-current/40 focus-visible:ring-2 focus-visible:ring-current aria-busy:opacity-60"
      >
        {options.map((c) => (
          <option key={c} value={c} className="text-ink">
            {LABEL[c]}
          </option>
        ))}
      </select>
      <svg viewBox="0 0 20 20" className="pointer-events-none absolute right-2 size-3.5 opacity-70" fill="currentColor" aria-hidden>
        <path d="M5.5 7.5 10 12l4.5-4.5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
      </svg>
    </label>
  );
}
