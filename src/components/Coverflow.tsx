"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

export interface CoverItem {
  id: string;
  name: string;
  handle: string;
  imageUrl: string;
  backdrop: [string, string];
  niches: string[];
  price: string;
  bio: string;
}

/**
 * Carrossel em perspectiva: o cartão do centro em destaque, os vizinhos
 * menores, girados e desfocados. Avança sozinho; pausa no mouse ou no toque.
 */
export function Coverflow({ items }: { items: CoverItem[] }) {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchX = useRef<number | null>(null);
  const n = items.length;

  const go = useCallback((delta: number) => setActive((a) => (a + delta + n) % n), [n]);

  useEffect(() => {
    if (paused || n < 2) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const t = setInterval(() => go(1), 4200);
    return () => clearInterval(t);
  }, [paused, go, n]);

  if (n === 0) return null;

  return (
    <div
      className="relative"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        touchX.current = e.touches[0].clientX;
        setPaused(true);
      }}
      onTouchEnd={(e) => {
        const start = touchX.current;
        touchX.current = null;
        if (start === null) return;
        const dx = e.changedTouches[0].clientX - start;
        if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="relative mx-auto h-[460px] w-full max-w-5xl [perspective:1400px] sm:h-[520px]">
        {items.map((item, i) => {
          let offset = i - active;
          if (offset > n / 2) offset -= n;
          if (offset < -n / 2) offset += n;
          const abs = Math.abs(offset);
          const hidden = abs > 2;
          return (
            <div
              key={item.id}
              aria-hidden={offset !== 0}
              className="absolute left-1/2 top-0 h-full w-[260px] sm:w-[300px]"
              style={{
                transform: `translateX(calc(-50% + ${offset * 62}%)) translateZ(${-abs * 120}px) rotateY(${-offset * 14}deg) scale(${1 - abs * 0.1})`,
                opacity: hidden ? 0 : 1 - abs * 0.25,
                filter: abs ? `blur(${abs * 1.5}px) saturate(${1 - abs * 0.2})` : "none",
                zIndex: 10 - abs,
                pointerEvents: hidden ? "none" : "auto",
                transition:
                  "transform 0.62s cubic-bezier(0.2,0.72,0.2,1), opacity 0.62s cubic-bezier(0.2,0.72,0.2,1), filter 0.45s ease",
              }}
            >
              <div
                className="relative h-full overflow-hidden rounded-[30px] shadow-[0_30px_80px_-30px_rgba(46,52,120,0.55)] ring-1 ring-black/5"
                style={{ background: `linear-gradient(170deg, ${item.backdrop[0]}, ${item.backdrop[1]})` }}
                onClick={() => offset !== 0 && setActive(i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
                <img
                  src={item.imageUrl}
                  alt={`Avatar de ${item.name}`}
                  className={`absolute inset-0 size-full object-cover object-top ${offset === 0 ? "animate-breathe" : ""}`}
                />
                <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
                  <span className="flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                    <span className="size-1.5 animate-pulse rounded-full bg-white" /> ao vivo
                  </span>
                  <span className="rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
                    ✦ Avatar de IA
                  </span>
                </div>
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/30 to-transparent p-4 pt-16 text-white">
                  <p className="text-xl font-bold">{item.name}</p>
                  <p className="text-xs text-white/70">
                    {item.handle} · <span className="capitalize">{item.niches.join(" · ")}</span>
                  </p>
                  <div
                    className="grid transition-[grid-template-rows,opacity] duration-500"
                    style={{ gridTemplateRows: offset === 0 ? "1fr" : "0fr", opacity: offset === 0 ? 1 : 0 }}
                  >
                    <div className="overflow-hidden">
                      <p className="mt-2 text-sm text-white/85">{item.bio}</p>
                      <div className="mt-3 flex gap-2">
                        <Link
                          href={`/ao-vivo/${item.id}`}
                          tabIndex={offset === 0 ? 0 : -1}
                          className="bg-brand flex-1 whitespace-nowrap rounded-full px-3 py-2 text-center text-sm font-semibold"
                        >
                          Entrar na live
                        </Link>
                        <Link
                          href={`/avatares/${item.id}`}
                          tabIndex={offset === 0 ? 0 : -1}
                          className="whitespace-nowrap rounded-full bg-white/15 px-3 py-2 text-xs font-semibold backdrop-blur"
                        >
                          {item.price}
                        </Link>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-6 flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => go(-1)}
          aria-label="Avatar anterior"
          className="grid size-10 place-items-center rounded-full bg-white shadow ring-1 ring-black/5 transition hover:-translate-x-0.5"
        >
          ‹
        </button>
        <div className="flex gap-1.5">
          {items.map((item, i) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActive(i)}
              aria-label={`Ver ${item.name}`}
              className={`h-1.5 rounded-full transition-all duration-300 ${i === active ? "bg-brand w-7" : "w-1.5 bg-black/20"}`}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => go(1)}
          aria-label="Próximo avatar"
          className="grid size-10 place-items-center rounded-full bg-white shadow ring-1 ring-black/5 transition hover:translate-x-0.5"
        >
          ›
        </button>
      </div>
    </div>
  );
}
