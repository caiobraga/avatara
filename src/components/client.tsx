"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { FormState } from "@/app/actions";

/** Botão que chama uma Server Action já ligada ao pedido (action.bind(null, id)). */
export function ActionButton({
  action,
  label,
  variant = "ghost",
  confirmText,
}: {
  action: () => Promise<FormState>;
  label: string;
  variant?: "primary" | "ghost" | "danger";
  confirmText?: string;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<FormState>(null);
  const cls = {
    primary: "bg-ink text-white hover:bg-black",
    ghost: "bg-white ring-1 ring-black/10 hover:bg-stone-50",
    danger: "bg-white text-red-700 ring-1 ring-red-200 hover:bg-red-50",
  }[variant];
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (confirmText && !confirm(confirmText)) return;
          start(async () => setResult(await action()));
        }}
        className={`rounded-full px-4 py-2 text-sm font-medium disabled:opacity-50 ${cls}`}
      >
        {pending ? "…" : label}
      </button>
      {result?.error && <span className="text-sm text-red-700">{result.error}</span>}
    </span>
  );
}

/** Recusa com motivo, para o criador. */
export function RejectButton({ action }: { action: (reason: string) => Promise<FormState> }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        const reason = prompt("Por que recusar? O vendedor vai ver o motivo.");
        if (reason === null) return;
        start(async () => {
          await action(reason);
        });
      }}
      className="rounded-full bg-white px-4 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200 hover:bg-red-50 disabled:opacity-50"
    >
      {pending ? "…" : "Recusar"}
    </button>
  );
}

export function CopyButton({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
      className="rounded-full bg-white px-3 py-1.5 text-sm ring-1 ring-black/10 hover:bg-stone-50"
    >
      {copied ? "Copiado!" : label}
    </button>
  );
}

/**
 * Enquanto o pedido anda sozinho (Pix, aprovação, vídeo), consulta o status e
 * atualiza a página quando ele muda.
 */
export function LiveStatus({ orderId, status }: { orderId: string; status: string }) {
  const router = useRouter();
  const last = useRef(status);
  useEffect(() => {
    last.current = status;
    if (!["awaiting_payment", "awaiting_creator", "generating"].includes(status)) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/orders/${orderId}/status`, { cache: "no-store" });
        if (!res.ok) return;
        const { status: next } = (await res.json()) as { status: string };
        if (next !== last.current) {
          last.current = next;
          router.refresh();
        }
      } catch {
        // tenta no próximo ciclo
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [orderId, status, router]);
  return null;
}
