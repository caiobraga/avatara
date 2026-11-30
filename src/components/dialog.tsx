"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Modal de confirmação no lugar do confirm() e do prompt() do navegador. Usa o
 * <dialog> nativo (showModal): prende o foco, fecha com Esc e deixa o resto da
 * página inerte para o leitor de tela. Vai direto no <body> (portal), para o
 * <form> do modal nunca ficar dentro do formulário de quem o abriu.
 *
 * const dialog = useDialog();
 * if (await dialog.confirm({ title: "Apagar?", tone: "danger" })) …
 * const motivo = await dialog.ask({ title: "Por que recusar?" });
 * return <>…{dialog.element}</>;
 */

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** "danger": botão vermelho e ícone de alerta (apagar, revogar, descartar). */
  tone?: "default" | "danger";
}

export interface AskOptions extends ConfirmOptions {
  label?: string;
  placeholder?: string;
  /** Sem texto, o botão de confirmar fica desligado. */
  required?: boolean;
  maxLength?: number;
}

type Pending =
  | { kind: "confirm"; opts: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: "ask"; opts: AskOptions; resolve: (text: string | null) => void };

export function useDialog() {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setPending({ kind: "confirm", opts, resolve });
      }),
    [],
  );
  const ask = useCallback(
    (opts: AskOptions) =>
      new Promise<string | null>((resolve) => {
        setPending({ kind: "ask", opts, resolve });
      }),
    [],
  );

  const close = (value: boolean | string | null) => {
    if (!pending) return;
    if (pending.kind === "confirm") pending.resolve(value === true);
    else pending.resolve(typeof value === "string" ? value : null);
    setPending(null);
  };

  const element = pending ? (
    <DialogView
      key={pending.opts.title}
      kind={pending.kind}
      opts={pending.opts}
      onCancel={() => close(pending.kind === "confirm" ? false : null)}
      onConfirm={(text) => close(pending.kind === "confirm" ? true : (text ?? ""))}
    />
  ) : null;

  return { confirm, ask, element };
}

function DialogView(props: {
  kind: "confirm" | "ask";
  opts: AskOptions;
  onCancel: () => void;
  onConfirm: (text?: string) => void;
}) {
  const { opts } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();
  const [text, setText] = useState("");
  const danger = opts.tone === "danger";
  const blocked = props.kind === "ask" && opts.required && !text.trim();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    lockScroll();
    return () => {
      if (d?.open) d.close();
      unlockScroll();
    };
  }, []);

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={opts.message ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        props.onCancel();
      }}
      onClick={(e) => {
        // Clique fora do cartão (no fundo escuro) cancela.
        if (e.target === ref.current) props.onCancel();
      }}
      className="m-auto animate-dialog-in backdrop:animate-backdrop-in motion-reduce:animate-none motion-reduce:backdrop:animate-none w-[min(28rem,calc(100vw-2rem))] rounded-3xl bg-white p-0 text-foreground shadow-2xl ring-1 ring-black/5 backdrop:bg-ink/45 backdrop:backdrop-blur-sm"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          // O evento do React sobe pela árvore de componentes, mesmo num portal: não deixa chegar a um form de fora.
          e.stopPropagation();
          if (blocked) return;
          props.onConfirm(props.kind === "ask" ? text.trim() : undefined);
        }}
        className="space-y-5 p-6"
      >
        <div className="flex gap-4">
          <span
            aria-hidden
            className={`grid size-11 shrink-0 place-items-center rounded-2xl text-lg ${danger ? "bg-red-50 text-red-600" : "bg-brand-2/10 text-brand-2"}`}
          >
            {danger ? "!" : "?"}
          </span>
          <div className="min-w-0 space-y-1.5 pt-0.5">
            <h2 id={titleId} className="text-lg font-semibold leading-snug tracking-tight">
              {opts.title}
            </h2>
            {opts.message && (
              <div id={descId} className="text-sm leading-relaxed text-stone-600">
                {opts.message}
              </div>
            )}
          </div>
        </div>

        {props.kind === "ask" && (
          <label className="block space-y-1.5">
            {opts.label && <span className="text-sm font-medium">{opts.label}</span>}
            <textarea
              autoFocus
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit();
              }}
              rows={3}
              maxLength={opts.maxLength ?? 300}
              placeholder={opts.placeholder}
              className="w-full resize-none rounded-2xl border border-black/10 bg-stone-50 px-3 py-2 text-[15px] outline-none focus:border-brand-2 focus:bg-white"
            />
          </label>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={props.onCancel}
            autoFocus={props.kind === "confirm"}
            className="rounded-full bg-white px-5 py-2.5 text-sm font-medium ring-1 ring-black/10 hover:bg-stone-50"
          >
            {opts.cancelLabel ?? "Cancelar"}
          </button>
          <button
            type="submit"
            disabled={blocked}
            className={`rounded-full px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40 ${danger ? "bg-red-600 hover:bg-red-700" : "bg-ink hover:bg-black"}`}
          >
            {opts.confirmLabel ?? "Confirmar"}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

/** O fundo não rola com um modal aberto; um contador, para dois modais seguidos não deixarem a página presa. */
let locks = 0;
function lockScroll() {
  if (locks++ === 0) document.body.style.overflow = "hidden";
}
function unlockScroll() {
  locks = Math.max(0, locks - 1);
  if (locks === 0) document.body.style.overflow = "";
}
