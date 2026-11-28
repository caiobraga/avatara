import type { OrderStatus } from "@/db/schema";

export const STATUS_LABEL: Record<OrderStatus, string> = {
  blocked: "Bloqueado pela revisão",
  awaiting_payment: "Esperando pagamento",
  awaiting_creator: "Esperando o criador aprovar",
  generating: "Gerando o vídeo",
  ready: "Vídeo pronto",
  rejected: "Recusado pelo criador",
  failed: "Falha ao gerar o vídeo",
};

const TONE: Record<OrderStatus, string> = {
  blocked: "bg-red-50 text-red-800 ring-red-200",
  awaiting_payment: "bg-amber-50 text-amber-800 ring-amber-200",
  awaiting_creator: "bg-sky-50 text-sky-800 ring-sky-200",
  generating: "bg-violet-50 text-violet-800 ring-violet-200",
  ready: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  rejected: "bg-stone-100 text-stone-600 ring-stone-200",
  failed: "bg-red-50 text-red-800 ring-red-200",
};

export function StatusPill({ status }: { status: OrderStatus }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${TONE[status]}`}>
      {STATUS_LABEL[status]}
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

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <section className={`card-sheen rounded-3xl p-5 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 ${className}`}>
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
}: {
  src: string;
  alt: string;
  backdrop?: [string, string];
  className?: string;
}) {
  const bg = backdrop ?? ["#dbe4ff", "#f3d9fa"];
  return (
    <div
      className={`relative overflow-hidden ${className}`}
      style={{ background: `linear-gradient(170deg, ${bg[0]}, ${bg[1]})` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar (PNG local ou imagem externa) */}
      <img src={src} alt={alt} className="absolute inset-0 size-full object-cover object-top" />
    </div>
  );
}
