"use client";

import { useEffect, useMemo, useRef, useState, type ElementType, type ReactNode } from "react";

/** Revela o conteúdo quando ele entra na tela (uma vez), com atraso opcional. */
export function Reveal({
  children,
  delay = 0,
  as: Tag = "div",
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  as?: ElementType;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.12 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <Tag
      ref={ref}
      data-visible={visible}
      className={`reveal ${className}`}
      style={{ ["--reveal-delay" as string]: `${delay}ms` }}
    >
      {children}
    </Tag>
  );
}

/**
 * Conta de 0 até o valor quando aparece na tela. O HTML do servidor já traz o
 * valor final, que fica visível sem JavaScript e com menos movimento. Durante a
 * contagem, o valor final fica só para o leitor de tela (sr-only) e o número
 * que sobe é desenhado pelo CSS, então o texto da página nunca traz o número duas vezes.
 */
export function CountUp({
  to,
  prefix = "",
  suffix = "",
  decimals = 0,
  duration = 1600,
  currency,
  locale = "pt-BR",
}: {
  to: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  duration?: number;
  /** Se vier, formata como dinheiro compacto na moeda e no formato locais ("R$ 46,7 mi", "$8.4M"). */
  currency?: string;
  locale?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // Guarda o progresso (0 a 1), não o valor: o número visível sempre vem do `to` e do `fmt` atuais,
  // então uma troca de moeda nunca mostra o número velho com o símbolo novo.
  const [progress, setProgress] = useState(1);
  // Um formatador só, e não um por quadro da animação.
  const fmt = useMemo(
    () =>
      currency
        ? new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 })
        : new Intl.NumberFormat(locale, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }),
    [currency, locale, decimals],
  );
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const io = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      io.disconnect();
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduce) return;
      setProgress(0);
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 4);
        setProgress(eased);
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [to, duration]);
  const animating = progress < 1;
  return (
    <span ref={ref} className="tabular-nums">
      <span className={animating ? "sr-only" : undefined}>
        {prefix}
        {fmt.format(to)}
        {suffix}
      </span>
      {/* O número que sobe vem do CSS (data-count): no HTML, o valor aparece uma vez só, o final. */}
      {animating && (
        <span
          aria-hidden
          data-count={`${prefix}${fmt.format(to * progress)}${suffix}`}
          className="after:content-[attr(data-count)]"
        />
      )}
    </span>
  );
}
