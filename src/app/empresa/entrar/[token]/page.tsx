import type { Metadata } from "next";
import { connection } from "next/server";
import { EnterButton } from "@/components/company/CompanyControls";
import { CompanyLogo } from "@/components/company/Shell";
import { bodyClass, ButtonLink, eyebrowClass, hintClass, Notice, PageShell, Panel, pageTitleClass } from "@/components/kit";
import { currentCompany } from "@/lib/company";
import { readAccessToken } from "@/lib/company-access";
import { getCompany } from "@/lib/company-data";

/**
 * O link de acesso de outro navegador. Abrir o link não entra sozinho: a página
 * mostra a empresa e pede um toque (uma imagem ou um site de fora não trocam a
 * empresa deste navegador, e a prévia de um app de mensagens não faz nada).
 */
export const metadata: Metadata = { title: "Entrar na empresa", robots: { index: false }, referrer: "no-referrer" };

export default async function EnterPage({ params }: PageProps<"/empresa/entrar/[token]">) {
  await connection();
  const { token } = await params;
  const id = await readAccessToken(token);
  const [company, here] = await Promise.all([id ? getCompany(id) : null, currentCompany()]);

  if (!company) {
    return (
      <PageShell width="narrow">
        <Panel padding="lg" className="mx-auto max-w-lg space-y-4 text-center">
          <span aria-hidden className="mx-auto grid size-14 place-items-center rounded-2xl bg-amber-50 text-2xl ring-1 ring-amber-200">
            ⏱
          </span>
          <h1 className="text-2xl font-black tracking-tight text-ink">Este link expirou ou não vale</h1>
          <p className={bodyClass}>
            O link de acesso vale por 24 horas. Peça um novo a quem já está na empresa: em Perfil, toque em{" "}
            <b className="font-semibold text-ink">Abrir em outro navegador</b>.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <ButtonLink href="/" variant="secondary">
              Ir para o início
            </ButtonLink>
            <ButtonLink href="/empresa/nova" variant="ghost">
              Criar uma empresa
            </ButtonLink>
          </div>
        </Panel>
      </PageShell>
    );
  }

  if (here?.id === company.id) {
    return (
      <PageShell width="narrow">
        <Panel padding="lg" className="mx-auto max-w-lg space-y-4 text-center">
          <CompanyLogo name={company.name} logoUrl={company.logoUrl} size="size-16" className="mx-auto" />
          <h1 className="text-2xl font-black tracking-tight text-ink">Este navegador já está em {company.name}</h1>
          <ButtonLink href="/empresa" variant="primary">
            Ir para o painel
          </ButtonLink>
        </Panel>
      </PageShell>
    );
  }

  return (
    <PageShell width="narrow">
      <Panel padding="lg" className="mx-auto max-w-lg space-y-6">
        <div className="grid justify-items-center gap-4 text-center">
          <CompanyLogo name={company.name} logoUrl={company.logoUrl} size="size-20" />
          <div className="space-y-2">
            <p className={eyebrowClass}>Link de acesso</p>
            <h1 className={pageTitleClass}>{company.name}</h1>
          </div>
          <p className={bodyClass}>
            Entre para ver os pedidos, os produtos e o perfil desta empresa neste navegador. Só entre se você é da empresa.
          </p>
        </div>
        {here && (
          <Notice tone="warning">
            Este navegador está em <b className="font-semibold">{here.name}</b>. Ao entrar, ele passa para {company.name}.
          </Notice>
        )}
        <div className="grid justify-items-center gap-3">
          <EnterButton token={token} companyName={company.name} />
          <p className={`text-center ${hintClass}`}>Sem senha: a empresa fica guardada neste navegador.</p>
        </div>
      </Panel>
    </PageShell>
  );
}
