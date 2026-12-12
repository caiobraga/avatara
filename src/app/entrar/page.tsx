import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { browserCreatorIds, myCreatorIds } from "@/app/criador/access";
import { SignInForm, SignUpForm } from "@/components/AuthForms";
import { eyebrowClass, PageShell, Panel } from "@/components/kit";
import { currentAccountId, safeNext } from "@/lib/auth";
import { currentCompanyId } from "@/lib/company";

export const metadata: Metadata = { title: "Entrar", robots: { index: false } };

/**
 * Entrar na conta do Avatara, ou criar uma (?modo=criar). Quem já entrou vai
 * direto para o destino (?next=). Avatares deste navegador ainda sem conta
 * passam para a conta ao entrar ou criar (lib/auth.ts).
 */
export default function EnterPage({ searchParams }: PageProps<"/entrar">) {
  return (
    <PageShell width="narrow">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-black/5" />}>
        <Enter searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function Enter({ searchParams }: { searchParams: PageProps<"/entrar">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const next = safeNext(one(params.next), "/entrar");
  if (await currentAccountId()) {
    if (next !== "/entrar") redirect(next);
    if (await currentCompanyId()) redirect("/empresa");
    redirect((await myCreatorIds()).length ? "/criador" : "/cadastro");
  }
  const company = next === "/empresa" || next.startsWith("/empresa/");
  const creator = next === "/criador" || next.startsWith("/criador/");
  const creating = one(params.modo) === "criar";
  const claiming = (await browserCreatorIds()).length;
  let description = creating
    ? "Crie uma conta para cadastrar sua empresa ou seu avatar."
    : "Use seu e-mail e sua senha para acessar o Avatara.";
  if (company) {
    description = creating
      ? "Defina seu e-mail e sua senha. Depois, cadastre os dados da empresa."
      : "Entre para cadastrar sua empresa ou acessar o painel da loja.";
  } else if (creator) {
    description = creating
      ? "Com e-mail e senha, você cuida do seu avatar de qualquer aparelho."
      : "Entre para cuidar do seu avatar, aprovar pedidos e ver os seus vídeos.";
  }
  return (
    <>
      <header className="grid gap-2 text-center">
        <p className={eyebrowClass}>{company ? "Conta de empresa" : creator ? "Conta de criador" : "Avatara"}</p>
        <h1 className="text-4xl font-black tracking-tight text-ink">{creating ? "Criar conta" : "Entrar"}</h1>
        <p className="text-muted">{description}</p>
        {one(params.saiu) && <p className="text-sm font-semibold text-emerald-700">Você saiu da conta neste aparelho.</p>}
      </header>
      <Panel>{creating ? <SignUpForm next={next} claiming={claiming} /> : <SignInForm next={next} />}</Panel>
    </>
  );
}
