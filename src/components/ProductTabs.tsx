"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { backdropStyle } from "@/components/ui";
import { portraitSrcSet } from "@/lib/portrait";

export interface TabPanel {
  key: string;
  label: string;
  title: string;
  text: string;
  bullets: string[];
  image: string;
  /** Texto alternativo do rosto no celular (quem é o avatar). */
  imageAlt: string;
  backdrop: [string, string];
  overlay: "live" | "video" | "license";
}

/**
 * Abas em pílula com indicador que desliza, e o painel trocando com fade.
 * Segue o padrão de abas do WAI-ARIA: setas esquerda e direita trocam de aba.
 * Os três painéis ficam sempre no HTML (os inativos só transparentes e
 * `inert`), então o texto de todos chega a quem lê a página sem clicar.
 */
export function ProductTabs({ tabs }: { tabs: TabPanel[] }) {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  // Mede a aba ativa antes da pintura e de novo quando a lista muda de tamanho (a fonte carregou, por exemplo).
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

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    setActive(next);
    refs.current[next]?.focus();
  };

  return (
    <div>
      <div
        role="tablist"
        aria-label="Jeitos de o avatar trabalhar"
        className="relative mx-auto flex w-fit gap-1 rounded-full bg-white p-1 shadow-sm ring-1 ring-black/5"
      >
        <span
          aria-hidden
          className="bg-brand absolute inset-y-1 rounded-full shadow-md transition-all duration-300 ease-soft"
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
            id={`aba-${t.key}`}
            aria-selected={i === active}
            aria-controls={`painel-${t.key}`}
            tabIndex={i === active ? 0 : -1}
            onClick={() => setActive(i)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`relative z-10 rounded-full px-5 py-2 text-sm font-semibold transition-colors duration-300 ${
              // Até o indicador ser medido (HTML do servidor), a própria aba ativa leva o fundo.
              i === active ? `text-white ${indicator.width === 0 ? "bg-brand" : ""}` : "text-ink/70 hover:text-ink"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="relative mt-10 grid min-h-[540px] items-center">
        {tabs.map((t, i) => (
          <div
            key={t.key}
            role="tabpanel"
            id={`painel-${t.key}`}
            aria-labelledby={`aba-${t.key}`}
            inert={i !== active}
            className="col-start-1 row-start-1 grid items-center gap-10 transition-all duration-700 ease-out-expo md:grid-cols-2"
            style={{
              opacity: i === active ? 1 : 0,
              transform: i === active ? "none" : `translateY(${i < active ? -20 : 20}px)`,
              pointerEvents: i === active ? "auto" : "none",
            }}
          >
            <div className="order-2 md:order-1">
              <h3 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{t.title}</h3>
              <p className="mt-3 text-lg text-foreground/70">{t.text}</p>
              <ul className="mt-6 space-y-3">
                {t.bullets.map((b) => (
                  <li key={b} className="flex gap-3">
                    <span aria-hidden className="bg-brand mt-1.5 size-2 shrink-0 rounded-full" />
                    <span className="text-foreground/80">{b}</span>
                  </li>
                ))}
              </ul>
            </div>
            <PhoneMock panel={t} active={i === active} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** O que cada celular de exemplo mostra, para quem não vê a imagem. */
const PHONE_CAPTION: Record<TabPanel["overlay"], string> = {
  live: "Exemplo de live no celular: o público pergunta, o avatar responde com legenda e o cartão do produto aparece com o botão Comprar.",
  video: "Exemplo de vídeo vertical 9:16 de 32 segundos, com legenda e #publi.",
  license: "Exemplo do painel do criador: licença com consentimento ativo, aprovação de cada roteiro e 80% de cada vídeo.",
};

function PhoneMock({ panel, active }: { panel: TabPanel; active: boolean }) {
  return (
    <figure className="order-1 mx-auto md:order-2">
      <figcaption className="sr-only">{PHONE_CAPTION[panel.overlay]}</figcaption>
      <div className="relative h-[500px] w-[250px] rounded-[44px] bg-ink p-2.5 shadow-[0_40px_90px_-30px_rgba(46,52,120,0.6)]">
        <div
          className="relative h-full overflow-hidden rounded-[36px]"
          style={backdropStyle(panel.backdrop)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
          <img
            src={panel.image}
            srcSet={portraitSrcSet(panel.image)}
            sizes="230px"
            alt={panel.imageAlt}
            loading="lazy"
            decoding="async"
            className={`absolute inset-0 size-full object-cover object-top ${active ? "animate-breathe" : ""}`}
          />
          <div aria-hidden className="absolute left-1/2 top-2 h-5 w-20 -translate-x-1/2 rounded-full bg-ink" />
          {panel.overlay === "live" && (
            <>
              <span className="absolute left-3 top-10 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white">AO VIVO</span>
              <div className="absolute inset-x-3 bottom-24 space-y-1.5 text-[11px]">
                <p className="w-fit rounded-xl bg-black/45 px-2 py-1 text-white backdrop-blur">Esse sérum serve pra pele oleosa?</p>
                <p className="w-fit rounded-xl bg-white/90 px-2 py-1">Serve sim! A textura é bem leve.</p>
              </div>
              <div className="animate-bob absolute inset-x-3 bottom-3 flex items-center gap-2 rounded-2xl bg-white/95 p-2">
                <span aria-hidden className="grid size-9 place-items-center rounded-lg bg-orange-50 text-lg">🍊</span>
                <span className="text-[11px] font-semibold leading-tight">Sérum Vitamina C<br /><span className="text-brand">Comprar</span></span>
              </div>
            </>
          )}
          {panel.overlay === "video" && (
            <>
              <div className="absolute inset-x-3 top-10 flex justify-between text-[10px] font-semibold text-white">
                <span className="rounded-full bg-black/45 px-2 py-0.5 backdrop-blur">9:16 · 0:32</span>{" "}
                <span className="rounded-full bg-black/45 px-2 py-0.5 backdrop-blur">#publi</span>
              </div>
              <div className="absolute inset-x-0 bottom-20 text-center">
                <span className="rounded-lg bg-black/60 px-2 py-1 text-[12px] font-semibold text-white">Air fryer que cabe na rotina 🍟</span>
              </div>
              <div className="absolute inset-x-3 bottom-4 h-1 overflow-hidden rounded-full bg-white/30">
                <div className="bg-brand h-full w-2/3" />
              </div>
            </>
          )}
          {panel.overlay === "license" && (
            <div className="animate-bob absolute inset-x-3 bottom-3 space-y-1.5 rounded-2xl bg-white/95 p-3 text-[11px]">
              <p className="font-semibold">Licença do avatar</p>
              <p className="flex justify-between"><span>Consentimento</span>{" "}<span className="text-emerald-600">✓ ativo</span></p>
              <p className="flex justify-between"><span>Aprovar cada roteiro</span>{" "}<span className="text-emerald-600">✓</span></p>
              <p className="flex justify-between"><span>Ganho do mês</span>{" "}<span className="font-bold">80%</span></p>
            </div>
          )}
        </div>
      </div>
    </figure>
  );
}
