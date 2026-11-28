"use client";

import { useTransition } from "react";
import { setCurrencyAction } from "@/app/actions";
import type { Currency } from "@/lib/currency";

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

/** Moeda detectada pelo país; a pessoa pode trocar. */
export function CurrencyPicker({ current, options }: { current: Currency; options: Currency[] }) {
  const [pending, start] = useTransition();
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">Moeda</span>
      <select
        value={current}
        disabled={pending}
        onChange={(e) => start(() => setCurrencyAction(e.target.value as Currency))}
        className="cursor-pointer appearance-none rounded-full bg-transparent py-1.5 pl-3 pr-7 text-sm font-medium outline-none ring-1 ring-current/20 hover:ring-current/40"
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
