"use client";

/**
 * Os formulários da conta de criador: entrar, criar conta e trocar a senha
 * (app/conta/actions.ts). O navegador oferece guardar a senha (autocomplete).
 */
import Link from "next/link";
import { useActionState } from "react";
import { changePasswordAction, signInAction, signUpAction, type AuthState } from "@/app/conta/actions";
import { FormError } from "@/components/client";
import { buttonClass, hintClass, inputClass, labelClass } from "@/components/kit";

function Field({
  label,
  name,
  type,
  autoComplete,
  hint,
  minLength,
}: {
  label: string;
  name: string;
  type: string;
  autoComplete: string;
  hint?: string;
  minLength?: number;
}) {
  return (
    <label className="grid gap-1.5">
      <span className={labelClass}>{label}</span>
      <input
        name={name}
        type={type}
        required
        autoComplete={autoComplete}
        minLength={minLength}
        maxLength={200}
        className={inputClass}
      />
      {hint && <span className={hintClass}>{hint}</span>}
    </label>
  );
}

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(signInAction, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="next" value={next} />
      <Field label="E-mail" name="email" type="email" autoComplete="email" />
      <Field label="Senha" name="password" type="password" autoComplete="current-password" />
      <FormError message={state?.error} />
      <button type="submit" disabled={pending} className={buttonClass("primary")}>
        {pending ? "Entrando…" : "Entrar"}
      </button>
      <p className={hintClass}>
        Ainda não tem conta?{" "}
        <Link href={`/entrar?modo=criar&next=${encodeURIComponent(next)}`} className="font-semibold text-brand hover:underline">
          Criar conta
        </Link>
      </p>
    </form>
  );
}

export function SignUpForm({ next, claiming }: { next: string; claiming: number }) {
  const [state, action, pending] = useActionState<AuthState, FormData>(signUpAction, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="next" value={next} />
      <Field label="E-mail" name="email" type="email" autoComplete="email" />
      <Field
        label="Senha"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={8}
        hint="Pelo menos 8 caracteres. Use uma senha que você não usa em outro site."
      />
      <Field label="Repita a senha" name="confirm" type="password" autoComplete="new-password" minLength={8} />
      {claiming > 0 && (
        <p className="rounded-2xl bg-brand/5 p-3 text-sm text-ink">
          {claiming === 1 ? "O avatar que você cadastrou neste navegador passa" : `Os ${claiming} avatares que você cadastrou neste navegador passam`}{" "}
          para esta conta: depois, entre de qualquer aparelho.
        </p>
      )}
      <FormError message={state?.error} />
      <button type="submit" disabled={pending} className={buttonClass("primary")}>
        {pending ? "Criando…" : "Criar conta"}
      </button>
      <p className={hintClass}>
        Já tem conta?{" "}
        <Link href={`/entrar?next=${encodeURIComponent(next)}`} className="font-semibold text-brand hover:underline">
          Entrar
        </Link>
      </p>
    </form>
  );
}

export function ChangePasswordForm() {
  const [state, action, pending] = useActionState<AuthState, FormData>(changePasswordAction, null);
  return (
    <form action={action} className="grid gap-4">
      <Field label="Senha atual" name="current" type="password" autoComplete="current-password" />
      <Field label="Senha nova" name="password" type="password" autoComplete="new-password" minLength={8} />
      <Field label="Repita a senha nova" name="confirm" type="password" autoComplete="new-password" minLength={8} />
      <FormError message={state?.error} />
      {state?.ok && <p className="text-sm text-emerald-700">{state.ok}</p>}
      <button type="submit" disabled={pending} className={buttonClass("ghost", "sm")}>
        {pending ? "Trocando…" : "Trocar a senha"}
      </button>
    </form>
  );
}
