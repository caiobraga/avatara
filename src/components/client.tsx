"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import type { FormState } from "@/app/actions";
import { buttonClass } from "@/components/kit";
import type { OrderStatus } from "@/db/schema";
import { useDialog, type ConfirmOptions } from "./dialog";

/**
 * onSubmit dos formulários com useActionState. Envia pela action dentro de uma
 * transição e cancela o envio nativo: assim o React 19 não limpa os campos quando
 * a action devolve um erro. O <form> também leva `action={action}`, só para o envio
 * antes da hidratação: aí o HTML do servidor sai como POST para a Server Action, e
 * não como GET com os dados na URL.
 */
export function submitWith(action: (data: FormData) => void) {
  return (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(() => action(data));
  };
}

/** Erro de um formulário, lido na hora pelo leitor de tela. */
export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <span role="alert" className="text-sm font-medium text-red-700">
      {message}
    </span>
  );
}

/** As variantes do ActionButton nos botões do kit. */
const ACTION_VARIANT = { primary: "primary", ghost: "secondary", danger: "danger" } as const;

/** Botão que chama uma Server Action já ligada ao pedido (action.bind(null, id)). */
export function ActionButton({
  action,
  label,
  variant = "ghost",
  confirm,
}: {
  action: () => Promise<FormState>;
  label: string;
  variant?: "primary" | "ghost" | "danger";
  /** Pergunta num modal antes de chamar a action (para o que não dá para desfazer). */
  confirm?: ConfirmOptions;
}) {
  const [pending, start] = useTransition();
  const dialog = useDialog();
  const [result, setResult] = useState<FormState>(null);
  const cls = buttonClass(ACTION_VARIANT[variant], "sm");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        aria-busy={pending}
        onClick={async () => {
          if (confirm && !(await dialog.confirm(confirm))) return;
          start(async () => setResult(await action()));
        }}
        className={cls}
      >
        {pending ? "Aguarde…" : label}
      </button>
      <ActionResult result={result} />
      {dialog.element}
    </span>
  );
}

/** Resultado de uma action: o erro é lido na hora pelo leitor de tela (alert); o ok, sem interromper (status). */
function ActionResult({ result }: { result: FormState }) {
  if (result?.error) {
    return (
      <span role="alert" className="text-sm font-medium text-red-700">
        {result.error}
      </span>
    );
  }
  if (result?.ok) {
    return (
      <span role="status" className="text-sm font-medium text-emerald-700">
        {result.ok}
      </span>
    );
  }
  return null;
}

/** Recusa com motivo, para o criador. */
export function RejectButton({ action }: { action: (reason: string) => Promise<FormState> }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<FormState>(null);
  const dialog = useDialog();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        aria-busy={pending}
        onClick={async () => {
          const reason = await dialog.ask({
            title: "Recusar este roteiro?",
            message: "O vendedor vai ver o motivo. Sem motivo, ele lê que você preferiu não divulgar o produto.",
            label: "Motivo (opcional)",
            placeholder: "Ex.: não divulgo este tipo de produto",
            confirmLabel: "Recusar",
            tone: "danger",
          });
          if (reason === null) return;
          start(async () => setResult(await action(reason)));
        }}
        className={buttonClass("danger", "sm")}
      >
        {pending ? "Aguarde…" : "Recusar"}
      </button>
      <ActionResult result={result} />
      {dialog.element}
    </span>
  );
}

/**
 * Copia um texto (ex.: o Pix copia e cola). Sem a API de área de transferência
 * (navegador antigo, página sem HTTPS), diz que não deu; o texto já está na tela.
 */
export function CopyButton({ text, label = "Copiar" }: { text: string; label?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={async () => {
          let next: "copied" | "failed";
          try {
            if (!navigator.clipboard) throw new Error("sem clipboard");
            await navigator.clipboard.writeText(text);
            next = "copied";
          } catch {
            next = "failed";
          }
          setStatus(next);
          setTimeout(() => setStatus("idle"), next === "failed" ? 5000 : 2000);
        }}
        className={buttonClass("secondary", "sm")}
      >
        {label}
      </button>
      <span role="status" className="text-sm text-muted">
        {status === "copied" ? "Copiado!" : status === "failed" ? "Não deu para copiar: toque e segure o código acima." : ""}
      </span>
    </span>
  );
}

/** De quanto em quanto tempo consultar, por etapa; as outras não mudam sozinhas. */
const POLLING: Partial<Record<OrderStatus, number>> = {
  awaiting_payment: 4000,
  generating: 4000,
  // O criador pode levar horas para aprovar: não precisa ser a cada 4 s.
  awaiting_creator: 30000,
};

/**
 * Enquanto o pedido anda sozinho (Pix, aprovação, vídeo), consulta o status e
 * atualiza a página quando ele muda. Com a aba oculta, não consulta; ao voltar
 * para a aba, consulta na hora.
 */
export function LiveStatus({
  orderId,
  status,
  step = null,
  every: everyMs,
}: {
  orderId: string;
  status: OrderStatus;
  step?: string | null;
  /** Intervalo próprio (ms), para uma etapa que anda mais rápido que o status (a cena). */
  every?: number;
}) {
  const router = useRouter();
  const last = useRef(`${status}/${step ?? ""}`);
  useEffect(() => {
    last.current = `${status}/${step ?? ""}`;
    const every = everyMs ?? POLLING[status];
    if (!every) return;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/orders/${orderId}/status`, { cache: "no-store" });
        if (!res.ok) return;
        // A etapa muda dentro de "gerando" (a Anam terminou e falta o selo): a página também atualiza.
        const body = (await res.json()) as { status: OrderStatus; step?: string | null };
        const next = `${body.status}/${body.step ?? ""}`;
        if (next !== last.current) {
          last.current = next;
          router.refresh();
        }
      } catch {
        // tenta no próximo ciclo
      }
    };
    const timer = setInterval(tick, every);
    const onVisible = () => {
      if (!document.hidden) void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [orderId, status, step, everyMs, router]);
  return null;
}
