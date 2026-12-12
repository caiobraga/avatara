import { Montserrat } from "next/font/google";
import { useId } from "react";

/**
 * Marca do Avatara: um "A" de fita dobrada com um play no vão (o avatar que fala em
 * vídeo). Desenho vetorial próprio, refeito em 12/12/2026 a partir da referência que
 * o Caio escolheu; nenhuma imagem é usada. O mesmo desenho está em src/app/icon.svg
 * (aba do navegador): mude os dois juntos.
 */

/** Nome "avatara" em Montserrat SemiBold, como na referência. Só carrega o peso 600. */
const wordmark = Montserrat({ subsets: ["latin"], weight: "600", display: "swap" });

/** Coordenadas da referência (1576 × 1214), cortadas pelo viewBox. */
const VIEWBOX = "528 206 634 536";
/** A fita de trás, com o play vazado (evenodd). */
const BACK =
  "M548 688L742 262Q762 214 812 214L886 214Q934 214 954 260L1134 662Q1162 735 1090 735L968 735" +
  "Q918 735 902 706L896 696Q890 688 876 688L760 688L694 727Q682 735 664 735L590 735Q530 735 548 688Z" +
  "M765 386L966 503Q984 514 966 526L765 676Z";
/** A dobra da perna esquerda, por cima. */
const FRONT =
  "M548 688Q530 735 590 735L664 735Q682 735 694 727L760 688L765 688L765 400Q762 380 738 380Q700 380 680 410Z";

export function LogoMark({
  className = "h-8 w-auto",
  variant = "gradient",
}: {
  className?: string;
  /** gradient: ciano → violeta → magenta. mono: uma cor só (currentColor), para fundos de cor chapada. */
  variant?: "gradient" | "mono";
}) {
  // No React 19.3 o useId já sai sem dois-pontos (_R_..._), válido em url(#id).
  const id = useId();
  if (variant === "mono") {
    return (
      <svg viewBox={VIEWBOX} className={className} aria-hidden>
        <path fill="currentColor" fillRule="evenodd" d={BACK} />
        <path fill="currentColor" d={FRONT} />
        {/* A dobra um tom mais escura, para o "A" continuar legível em uma cor. */}
        <path fill="#000" fillOpacity={0.22} d={FRONT} />
      </svg>
    );
  }
  return (
    <svg viewBox={VIEWBOX} className={className} aria-hidden>
      <defs>
        <linearGradient id={`${id}b`} gradientUnits="userSpaceOnUse" x1="700" y1="260" x2="1150" y2="730">
          <stop offset="0" stopColor="#6BE9F8" />
          <stop offset="0.42" stopColor="#8C80F7" />
          <stop offset="0.72" stopColor="#A866F6" />
          <stop offset="1" stopColor="#D15DF6" />
        </linearGradient>
        <linearGradient id={`${id}f`} gradientUnits="userSpaceOnUse" x1="770" y1="385" x2="590" y2="735">
          <stop offset="0" stopColor="#5A3FD8" />
          <stop offset="0.4" stopColor="#5B8EF6" />
          <stop offset="1" stopColor="#68F2F9" />
        </linearGradient>
      </defs>
      <path fill={`url(#${id}b)`} fillRule="evenodd" d={BACK} />
      <path fill={`url(#${id}f)`} d={FRONT} />
    </svg>
  );
}

export function Logo({ tone = "dark" }: { tone?: "dark" | "light" }) {
  return (
    <span className="flex items-center gap-[0.3em] text-[length:var(--logo-size,1.4rem)]">
      <LogoMark className="w-[1.27em] shrink-0" />
      <span
        className={`${wordmark.className} font-semibold leading-none tracking-[-0.035em] ${tone === "light" ? "text-white" : "text-ink"}`}
      >
        avatara
      </span>
    </span>
  );
}
