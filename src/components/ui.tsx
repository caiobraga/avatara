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
      className={`inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-white ${className}`}
    >
      ✦ Avatar de IA
    </span>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-3xl bg-white p-5 shadow-sm ring-1 ring-black/5 ${className}`}>{children}</section>;
}
