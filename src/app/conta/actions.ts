"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { browserCreatorIds } from "@/app/criador/access";
import { AuthError, changePassword, currentAccountId, normalizeEmail, safeNext, signIn, signOut, signOutEverywhere, signUp } from "@/lib/auth";
import { callerKey, QuotaError, takeQuota, withinBurstLimit } from "@/lib/guard";

/** As ações da conta de criador (lib/auth.ts): criar, entrar, sair, trocar a senha. */

export type AuthState = { error?: string; ok?: string; field?: string } | null;

/** O cookie antigo de avatar sai quando o avatar passa para a conta: o acesso fica só com ela. */
const CREATOR_COOKIE = "avatara_criador";

async function guardAttempt(email: string): Promise<string | null> {
  try {
    await takeQuota("login");
  } catch (err) {
    if (err instanceof QuotaError) return err.message;
    throw err;
  }
  // Freio por e-mail: tentativas seguidas na mesma conta, de qualquer rede.
  if (!(await withinBurstLimit(`login:${normalizeEmail(email)}`))) {
    return "Muitas tentativas seguidas. Espere um minuto e tente de novo.";
  }
  if (!(await withinBurstLimit(`login:ip:${(await callerKey()) ?? "anon"}`))) {
    return "Muitas tentativas seguidas. Espere um minuto e tente de novo.";
  }
  return null;
}

async function enter(kind: "signup" | "signin", formData: FormData): Promise<AuthState> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const next = safeNext(formData.get("next"));
  if (kind === "signup" && password !== String(formData.get("confirm") ?? "")) {
    return { error: "As duas senhas não são iguais.", field: "confirm" };
  }
  const blocked = await guardAttempt(email);
  if (blocked) return { error: blocked };
  try {
    const browser = await browserCreatorIds();
    const claimed = kind === "signup" ? await signUp(email, password, browser) : await signIn(email, password, browser);
    if (claimed > 0) (await cookies()).delete(CREATOR_COOKIE);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    console.error(JSON.stringify({ event: `auth.${kind}_failed`, error: String(err) }));
    return { error: "Não deu agora. Tente de novo." };
  }
  redirect(next);
}

export async function signUpAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  return enter("signup", formData);
}

export async function signInAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  return enter("signin", formData);
}

export async function signOutAction(): Promise<void> {
  await signOut();
  redirect("/entrar?saiu=1");
}

export async function signOutEverywhereAction(): Promise<void> {
  await signOutEverywhere();
  redirect("/entrar?saiu=1");
}

export async function changePasswordAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const next = String(formData.get("password") ?? "");
  if (next !== String(formData.get("confirm") ?? "")) return { error: "As duas senhas novas não são iguais." };
  const blocked = await guardAttempt(`conta:${(await currentAccountId()) ?? "nenhuma"}`);
  if (blocked) return { error: blocked };
  try {
    await changePassword(String(formData.get("current") ?? ""), next);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    console.error(JSON.stringify({ event: "auth.change_failed", error: String(err) }));
    return { error: "Não deu agora. Tente de novo." };
  }
  refresh();
  return { ok: "Senha trocada. Os outros aparelhos saíram da conta." };
}
