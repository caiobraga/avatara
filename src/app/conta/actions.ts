"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { AuthError, changePassword, currentAccountId, safeNext, signOut, signOutEverywhere } from "@/lib/auth";
import { enterAccount, type EnterKind, guardAttempt } from "./enter";

/** As ações da conta de criador (lib/auth.ts): criar, entrar, sair, trocar a senha. */

export type AuthState = { error?: string; ok?: string; field?: string } | null;

async function enter(kind: EnterKind, formData: FormData): Promise<AuthState> {
  const entered = await enterAccount(kind, formData);
  if ("error" in entered) return entered.field === "confirm" ? entered : { error: entered.error };
  redirect(safeNext(formData.get("next")));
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
