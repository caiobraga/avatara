"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export interface OrderTab {
  key: string;
  label: string;
  /** Uma linha curta embaixo do rótulo (ex.: "Roteiro e vídeo pronto"). */
  hint?: string;
  content: ReactNode;
}

/**
 * Abas da página do avatar: "Pedir vídeo" e "Pedir live", lado a lado, em vez de
 * um formulário embaixo do outro. As duas ficam montadas (só a ativa aparece):
 * trocar de aba não apaga o que já foi digitado. A aba vai para `?pedir=` com
 * replaceState, para um recarregar ou um link abrir na mesma. Padrão de abas do
 * WAI-ARIA: setas esquerda e direita trocam de aba.
 */
export function OrderTabs({ tabs, initial, label }: { tabs: OrderTab[]; initial?: string; label: string }) {
  const start = Math.max(
    0,
    tabs.findIndex((t) => t.key === initial),
  );
  const [active, setActive] = useState(start);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current[active];
      if (el) setIndicator({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const list = refs.current[active]?.parentElement;
    if (!list) return;
    const ro = new ResizeObserver(measure);
    ro.observe(list);
    return () => ro.disconnect();
  }, [active]);

  const choose = (i: number) => {
    setActive(i);
    const url = new URL(window.location.href);
    url.searchParams.set("pedir", tabs[i].key);
    window.history.replaceState(window.history.state, "", url);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    choose(next);
    refs.current[next]?.focus();
  };

  return (
    <div className="space-y-6">
      <div
        role="tablist"
        aria-label={label}
        className="relative grid w-full grid-cols-2 gap-1 rounded-[22px] bg-white p-1 shadow-sm ring-1 ring-black/5 sm:w-fit sm:min-w-[440px]"
      >
        <span
          aria-hidden
          className="bg-brand absolute inset-y-1 rounded-[18px] shadow-md transition-all duration-300 ease-soft"
          style={{ left: indicator.left, width: indicator.width }}
        />
        {tabs.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`aba-pedir-${t.key}`}
            aria-selected={i === active}
            aria-controls={`painel-pedir-${t.key}`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => choose(i)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`relative z-10 rounded-[18px] px-5 py-2.5 text-left transition-colors duration-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 ${
              // Até o indicador ser medido (HTML do servidor), a própria aba ativa leva o fundo.
              i === active ? `text-white ${indicator.width === 0 ? "bg-brand" : ""}` : "text-ink/70 hover:text-ink"
            }`}
          >
            <span className="block text-sm font-bold">{t.label}</span>
            {t.hint && (
              <span className={`block text-xs ${i === active ? "text-white/80" : "text-muted"}`}>{t.hint}</span>
            )}
          </button>
        ))}
      </div>

      {tabs.map((t, i) => (
        <div
          key={t.key}
          role="tabpanel"
          id={`painel-pedir-${t.key}`}
          aria-labelledby={`aba-pedir-${t.key}`}
          hidden={i !== active}
        >
          {t.content}
        </div>
      ))}
    </div>
  );
}
