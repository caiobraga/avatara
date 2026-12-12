"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Badge, buttonClass } from "@/components/kit";
import { Portrait } from "@/components/ui";

/** Um avatar na troca: só o que a lista mostra (nada da foto do corpo nem da licença). */
export interface SwitcherItem {
  id: string;
  name: string;
  handle: string;
  imageUrl: string;
  backdrop: [string, string];
  demo: boolean;
  href: string;
}

/**
 * Troca de avatar compacta: abre uma lista e leva à mesma página com o outro
 * `?id=`. Sem JavaScript, o <details> abre e fecha sozinho; com ele, a lista
 * fecha com Esc ou com um toque fora, e abre para o lado que cabe na tela.
 */
export function AvatarSwitcherMenu({ items, currentId }: { items: SwitcherItem[]; currentId: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [alignRight, setAlignRight] = useState(false);
  const current = items.find((c) => c.id === currentId);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const close = (e: Event) => {
      if (!el.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        el.open = false;
        el.querySelector("summary")?.focus();
        return;
      }
      if (!el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details
      ref={ref}
      className="group relative"
      onToggle={(e) => {
        const el = e.currentTarget;
        if (!el.open) return;
        // A lista tem 18 rem: abre para a esquerda quando não cabe à direita do botão.
        const rect = el.getBoundingClientRect();
        setAlignRight(rect.left + 288 > window.innerWidth - 16);
      }}
    >
      <summary
        className={buttonClass(
          "secondary",
          "sm",
          `cursor-pointer list-none [&::-webkit-details-marker]:hidden ${current ? "pl-1.5" : ""}`,
        )}
      >
        {current && <Portrait src={current.imageUrl} alt="" backdrop={current.backdrop} className="size-6 rounded-full" />}
        Trocar de avatar
        <span aria-hidden className="text-xs transition group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div
        className={`absolute z-30 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-3xl bg-white p-2 shadow-[0_24px_60px_-20px_rgba(46,52,120,0.45)] ring-1 ring-black/10 ${
          alignRight ? "right-0" : "left-0"
        }`}
      >
        <ul aria-label="Seus avatares" className="max-h-80 overflow-y-auto">
          {items.map((c) => {
            const on = c.id === currentId;
            return (
              <li key={c.id}>
                <Link
                  href={c.href}
                  aria-current={on ? "page" : undefined}
                  onClick={() => {
                    if (ref.current) ref.current.open = false;
                  }}
                  className={`flex items-center gap-3 rounded-2xl px-2.5 py-2 text-sm transition focus-visible:outline-2 focus-visible:outline-brand-2 ${
                    on ? "bg-brand-2/10" : "hover:bg-black/5"
                  }`}
                >
                  <Portrait src={c.imageUrl} alt="" backdrop={c.backdrop} className="size-9 shrink-0 rounded-xl" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">{c.name}</span>
                    <span className="block truncate text-xs text-muted">{c.handle}</span>
                  </span>
                  {c.demo && <Badge>demo</Badge>}
                </Link>
              </li>
            );
          })}
        </ul>
        <Link
          href="/criador/novo"
          className="mt-1 flex items-center gap-2 rounded-2xl border-t border-black/5 px-3 py-2.5 text-sm font-semibold text-brand-2 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-brand-2"
        >
          <span aria-hidden>+</span> Licenciar outro avatar
        </Link>
      </div>
    </details>
  );
}
