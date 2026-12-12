import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ChangePasswordForm } from "@/components/AuthForms";
import { buttonClass, hintClass, PageShell, Panel, SectionHeader } from "@/components/kit";
import { currentAccountEmail } from "@/lib/auth";
import { signOutAction, signOutEverywhereAction } from "./actions";

export const metadata: Metadata = { title: "Sua conta", robots: { index: false } };

/** A conta de criador: o e-mail, trocar a senha e sair (neste aparelho ou em todos). */
export default function AccountPage() {
  return (
    <PageShell width="narrow">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-black/5" />}>
        <Account />
      </Suspense>
    </PageShell>
  );
}

async function Account() {
  await connection();
  const email = await currentAccountEmail();
  if (!email) redirect("/entrar?next=/conta");
  return (
    <>
      <header className="grid gap-2">
        <h1 className="text-4xl font-black tracking-tight text-ink">Sua conta</h1>
        <p className="text-muted">
          Você entrou como <strong className="text-ink">{email}</strong>.
        </p>
      </header>
      <Panel>
        <SectionHeader title="Sair" description="Neste aparelho, ou em todos onde você entrou (se perdeu um celular, por exemplo)." />
        <div className="flex flex-wrap gap-2">
          <form action={signOutAction}>
            <button type="submit" className={buttonClass("primary", "sm")}>
              Sair
            </button>
          </form>
          <form action={signOutEverywhereAction}>
            <button type="submit" className={buttonClass("ghost", "sm")}>
              Sair de todos os aparelhos
            </button>
          </form>
        </div>
      </Panel>
      <Panel>
        <SectionHeader title="Trocar a senha" description="Os outros aparelhos saem da conta." />
        <ChangePasswordForm />
      </Panel>
      <p className={hintClass}>
        Esqueceu a senha? Por enquanto, fale com a gente: a recuperação por e-mail ainda não está pronta.
      </p>
    </>
  );
}
