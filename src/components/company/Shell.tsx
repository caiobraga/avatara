import Link from "next/link";
import type { ReactNode } from "react";
import { Badge, type BadgeTone } from "@/components/kit";
import { STATUS_LABEL } from "@/components/ui";
import type { OrderKind, OrderStatus } from "@/db/schema";

/**
 * Peças de servidor da área da empresa, por cima do kit (components/kit.tsx):
 * o logo da empresa, o selo de status do pedido e o quadro da foto do produto.
 */

/** Logo da empresa, ou a inicial do nome num quadrado escuro. */
export function CompanyLogo({
  name,
  logoUrl,
  size = "size-14",
  className = "",
}: {
  name: string;
  logoUrl: string | null;
  size?: string;
  className?: string;
}) {
  return logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element -- logo no R2
    <img
      src={logoUrl}
      alt=""
      className={`${size} shrink-0 rounded-2xl bg-white object-contain shadow-sm ring-1 ring-black/5 ${className}`}
    />
  ) : (
    <span
      aria-hidden
      className={`${size} grid shrink-0 place-items-center rounded-2xl bg-ink text-xl font-black text-white shadow-sm ${className}`}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** O tom do selo de cada status (o texto vem de STATUS_LABEL, o mesmo de Meus pedidos). */
export const ORDER_STATUS_TONE: Record<OrderStatus, BadgeTone> = {
  blocked: "danger",
  awaiting_payment: "warning",
  awaiting_creator: "info",
  generating: "brand",
  ready: "success",
  rejected: "neutral",
  failed: "danger",
  cancelled: "neutral",
};

/** Selo do status do pedido. Numa live, "pronto" quer dizer que os minutos estão liberados. */
export function OrderStatusBadge({ status, kind = "video" }: { status: OrderStatus; kind?: OrderKind }) {
  return (
    <Badge tone={ORDER_STATUS_TONE[status]}>
      {kind === "live" && status === "ready" ? "Live liberada" : STATUS_LABEL[status]}
    </Badge>
  );
}

/** Foto do produto num quadro, ou um quadro claro com a inicial. */
export function ProductPhoto({
  url,
  name,
  className = "",
  children,
}: {
  url: string | null;
  name: string;
  className?: string;
  /** Selos sobre a foto. */
  children?: ReactNode;
}) {
  return (
    <div className={`relative overflow-hidden bg-gradient-to-br from-stone-100 to-stone-200/70 ${className}`}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- foto do produto no R2
        <img src={url} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
      ) : (
        <span aria-hidden className="absolute inset-0 grid place-items-center text-4xl font-black text-stone-400/80">
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      {children}
    </div>
  );
}

/** "← Produtos": volta para a lista, acima do título da página. */
export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-1.5 rounded-full text-sm font-semibold text-muted transition hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2"
    >
      <span aria-hidden>←</span> {children}
    </Link>
  );
}
