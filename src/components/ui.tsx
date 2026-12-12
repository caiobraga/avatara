import type { CSSProperties } from "react";
import type { OrderKind, OrderStatus } from "@/db/schema";
import { DEFAULT_LOOK } from "@/lib/looks";
import { portraitSrcSet } from "@/lib/portrait";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  blocked: "Bloqueado pela revisão",
  awaiting_payment: "Esperando pagamento",
  awaiting_creator: "Esperando o criador aprovar",
  generating: "Esperando a gravação",
  ready: "Vídeo pronto",
  rejected: "Recusado pelo criador",
  failed: "Falha ao gerar o vídeo",
  cancelled: "Cancelado",
};

/** O tom de cada status, nos mesmos selos do kit (Badge). */
const TONE: Record<OrderStatus, string> = {
  blocked: "bg-red-50 text-red-800 ring-red-200",
  awaiting_payment: "bg-amber-50 text-amber-800 ring-amber-200",
  awaiting_creator: "bg-sky-50 text-sky-800 ring-sky-200",
  generating: "bg-violet-50 text-violet-800 ring-violet-200",
  ready: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  rejected: "bg-stone-100 text-stone-600 ring-stone-200",
  failed: "bg-red-50 text-red-800 ring-red-200",
  cancelled: "bg-stone-100 text-stone-500 ring-stone-200",
};

const DOT: Record<OrderStatus, string> = {
  blocked: "bg-red-500",
  awaiting_payment: "bg-amber-500",
  awaiting_creator: "bg-sky-500",
  generating: "bg-violet-500 animate-pulse",
  ready: "bg-emerald-500",
  rejected: "bg-stone-400",
  failed: "bg-red-500",
  cancelled: "bg-stone-400",
};

/** `kind`: numa live, "pronto" quer dizer que os minutos estão liberados. */
export function StatusPill({ status, kind = "video", minutes = false }: { status: OrderStatus; kind?: OrderKind; minutes?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold leading-5 ring-1 ${TONE[status]}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${DOT[status]}`} />
      {kind === "live" && status === "ready" ? "Live liberada" : minutes && status === "ready" ? "Minutos prontos" : STATUS_LABEL[status]}
    </span>
  );
}

export function AiBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white backdrop-blur ${className}`}
    >
      ✦ Avatar de IA
    </span>
  );
}

/** Pílula "ao vivo" sobre o retrato (vitrine e carrossel). */
export function LiveBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`flex w-fit items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white ${className}`}
    >
      <span className="size-1.5 animate-pulse rounded-full bg-white" /> ao vivo
    </span>
  );
}

/** Fundo em gradiente da sala de um avatar (cartões, retratos e telefone de exemplo). */
export function backdropStyle(b: [string, string]): CSSProperties {
  return { background: `linear-gradient(170deg, ${b[0]}, ${b[1]})` };
}

/** O mesmo cartão do Panel do kit (components/kit.tsx), para as páginas que ainda usam Card. */
export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section
      className={`card-sheen rounded-[28px] p-5 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 sm:p-6 ${className}`}
    >
      {children}
    </section>
  );
}

/** Retrato do avatar sobre o fundo da sala dele. */
export function Portrait({
  src,
  alt,
  backdrop,
  className = "",
  imgClassName = "",
  loading = "lazy",
  sizes,
}: {
  src: string;
  alt: string;
  backdrop?: [string, string];
  className?: string;
  imgClassName?: string;
  /** "eager" só para o retrato que aparece logo no topo da página: ele também vem com prioridade alta. */
  loading?: "lazy" | "eager";
  /** Largura na tela, para o navegador escolher no srcset (veja lib/portrait). */
  sizes?: string;
}) {
  const srcSet = sizes ? portraitSrcSet(src) : undefined;
  return (
    <div className={`relative overflow-hidden ${className}`} style={backdropStyle(backdrop ?? DEFAULT_LOOK.backdrop)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar (PNG local ou imagem externa) */}
      <img
        src={src}
        srcSet={srcSet}
        sizes={srcSet ? sizes : undefined}
        alt={alt}
        loading={loading}
        fetchPriority={loading === "eager" ? "high" : undefined}
        decoding="async"
        className={`absolute inset-0 size-full object-cover object-top ${imgClassName}`}
      />
    </div>
  );
}
