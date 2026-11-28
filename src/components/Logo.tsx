import { useId } from "react";

/**
 * Marca do Avatara: duas lentes sobrepostas (a pessoa e o gêmeo digital dela)
 * em vidro iridescente, com uma faísca de IA. Desenhada em SVG, sem imagem.
 */
export function LogoMark({ className = "size-9" }: { className?: string }) {
  // No React 19.3 o useId já sai sem dois-pontos (_R_..._), válido em url(#id).
  const id = useId();
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2e8bf5" />
          <stop offset="0.55" stopColor="#5a6cf2" />
          <stop offset="1" stopColor="#8257f0" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#aee4ed" />
          <stop offset="0.5" stopColor="#d5c9f4" />
          <stop offset="1" stopColor="#f5dffc" />
        </linearGradient>
        <linearGradient id={`${id}c`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.85" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* lente de trás: a pessoa */}
      <rect x="6" y="7" width="20" height="34" rx="10" fill={`url(#${id}a)`} />
      {/* lente da frente: o avatar, em vidro */}
      <rect x="20" y="7" width="20" height="34" rx="10" fill={`url(#${id}b)`} opacity="0.92" />
      {/* onde as duas se encontram */}
      <path d="M20 17a10 10 0 0 1 6 -9.2V40.2A10 10 0 0 1 20 31Z" fill="#ffffff" opacity="0.55" />
      {/* reflexo */}
      <rect x="23" y="10" width="6" height="13" rx="3" fill={`url(#${id}c)`} />
      {/* faísca de IA */}
      <path d="M40.5 3.5l1.1 2.9 2.9 1.1-2.9 1.1-1.1 2.9-1.1-2.9-2.9-1.1 2.9-1.1z" fill="#8257f0" />
    </svg>
  );
}

export function Logo({ tone = "dark" }: { tone?: "dark" | "light" }) {
  return (
    <span className="flex items-center gap-2">
      <LogoMark />
      <span
        className={`text-[1.35rem] font-extrabold tracking-[-0.03em] ${tone === "light" ? "text-white" : "text-ink"}`}
      >
        avatara
      </span>
    </span>
  );
}
