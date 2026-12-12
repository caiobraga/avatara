"use client";

import { useState, useTransition } from "react";
import {
  claimBrowserOrdersAction,
  createAccessLinkAction,
  enterWithLinkAction,
  setProductArchivedAction,
  revokeOtherBrowsersAction,
  signOutAction,
  type AccessLinkState,
} from "@/app/empresa/actions";
import { CopyButton } from "@/components/client";
import { buttonClass, inputClass, labelClass, type ButtonSize, type ButtonVariant } from "@/components/kit";
import type { CompanyFormState } from "@/lib/company-rules";
import { FormMessage, Spinner } from "./fields";

/** Botões da área da empresa: confirmação em dois passos, link de acesso, sair, trazer pedidos. */

/**
 * Ação com confirmação na própria tela (sem o confirm() do navegador): o
 * primeiro toque pergunta, o segundo faz.
 */
export function ConfirmAction({
  action,
  label,
  question,
  confirmLabel,
  variant = "secondary",
  size = "md",
}: {
  action: () => Promise<CompanyFormState>;
  label: string;
  question: string;
  confirmLabel: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const [asking, setAsking] = useState(false);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CompanyFormState>(null);
  if (!asking) {
    return (
      <div className="grid gap-3">
        <button
          type="button"
          onClick={() => {
            setResult(null);
            setAsking(true);
          }}
          className={buttonClass(variant, size, "w-fit")}
        >
          {label}
        </button>
        <FormMessage error={result?.error} ok={result?.ok} />
      </div>
    );
  }
  return (
    <div role="group" aria-label={question} className="grid gap-3 rounded-2xl bg-white p-4 text-sm ring-1 ring-black/10">
      <p className="text-ink">{question}</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          autoFocus
          onClick={() =>
            start(async () => {
              const r = await action();
              setResult(r);
              setAsking(false);
            })
          }
          className={buttonClass(variant === "danger" ? "danger" : "primary", "sm")}
        >
          {pending && <Spinner />}
          {pending ? "Aguarde…" : confirmLabel}
        </button>
        <button type="button" disabled={pending} onClick={() => setAsking(false)} className={buttonClass("ghost", "sm")}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

export function ArchiveProductButton({ productId, archived }: { productId: string; archived: boolean }) {
  return archived ? (
    <ConfirmAction
      action={setProductArchivedAction.bind(null, productId, false)}
      label="Tirar do arquivo"
      question="Tirar este produto do arquivo? Ele aparece de novo na lista e para pedir vídeos."
      confirmLabel="Sim, tirar do arquivo"
    />
  ) : (
    <ConfirmAction
      action={setProductArchivedAction.bind(null, productId, true)}
      label="Arquivar o produto"
      question="Arquivar este produto? Ele sai da lista, mas os pedidos feitos com ele continuam. Dá para voltar depois."
      confirmLabel="Sim, arquivar"
      variant="danger"
    />
  );
}

/** "Abrir em outro navegador": cria o link de 24 h e mostra para copiar. */
export function AccessLinkPanel() {
  const [pending, start] = useTransition();
  const [state, setState] = useState<AccessLinkState>(null);
  const until = state?.expiresAt
    ? new Date(state.expiresAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })
    : null;
  return (
    <div className="grid gap-3">
      {state?.link ? (
        <div className="grid gap-2">
          <label className="grid gap-1.5">
            <span className={labelClass}>Link de acesso</span>
            <input
              readOnly
              value={state.link}
              onFocus={(e) => e.currentTarget.select()}
              className={`${inputClass} font-mono text-xs`}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <CopyButton text={state.link} label="Copiar o link" />
            {until && <span className="text-xs text-muted">Vale até {until}.</span>}
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          onClick={() => start(async () => setState(await createAccessLinkAction()))}
          className={buttonClass("primary", "md", "w-fit")}
        >
          {pending && <Spinner />}
          {pending ? "Criando o link…" : "Abrir em outro navegador"}
        </button>
      )}
      <FormMessage error={state?.error} />
    </div>
  );
}

export function SignOutButton() {
  return (
    <ConfirmAction
      action={signOutAction}
      label="Sair deste navegador"
      question="Sair da empresa neste navegador? Nada é apagado. Para voltar, use um link de acesso criado em outro navegador da empresa."
      confirmLabel="Sim, sair"
      variant="danger"
    />
  );
}

/** Tira a empresa de todos os outros navegadores e invalida os links de acesso já criados. */
export function RevokeOthersButton() {
  return (
    <ConfirmAction
      action={revokeOtherBrowsersAction}
      label="Desconectar os outros navegadores"
      question="Desconectar todos os outros navegadores da empresa? Só este continua, e os links de acesso já enviados deixam de valer."
      confirmLabel="Sim, desconectar"
    />
  );
}

/** Entrar pelo link (a página mostra a empresa antes). */
export function EnterButton({ token, companyName }: { token: string; companyName: string }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CompanyFormState>(null);
  return (
    <div className="grid gap-3">
      <button
        type="button"
        disabled={pending}
        aria-busy={pending}
        onClick={() => start(async () => setResult(await enterWithLinkAction(token)))}
        className={buttonClass("brand", "lg", "w-full sm:w-fit")}
      >
        {pending && <Spinner />}
        {pending ? "Entrando…" : `Entrar em ${companyName}`}
      </button>
      <FormMessage error={result?.error} />
    </div>
  );
}

/** Traz os pedidos de "Meus pedidos" deste navegador para a empresa. */
export function ClaimOrdersButton({ count }: { count: number }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<CompanyFormState>(null);
  const n = count === 1 ? "1 pedido" : `${count} pedidos`;
  return (
    <div className="grid gap-3">
      {!result?.ok && (
        <button
          type="button"
          disabled={pending}
          aria-busy={pending}
          onClick={() => start(async () => setResult(await claimBrowserOrdersAction()))}
          className={buttonClass("primary", "md", "w-fit")}
        >
          {pending && <Spinner />}
          {pending ? "Trazendo…" : `Trazer ${n} deste navegador`}
        </button>
      )}
      <FormMessage error={result?.error} ok={result?.ok} />
    </div>
  );
}
