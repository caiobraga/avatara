import type { Metadata } from "next";
import { connection } from "next/server";
import { AccessLinkPanel, RevokeOthersButton, SignOutButton } from "@/components/company/CompanyControls";
import { CompanyForm } from "@/components/company/CompanyForms";
import { CompanyLogo } from "@/components/company/Shell";
import { bodyClass, ButtonLink, hintClass, PageHeader, PageShell, Panel, SectionHeader } from "@/components/kit";
import { currentAccountEmail } from "@/lib/auth";
import { companyOrSignup } from "@/lib/company";
import { formatCnpj, formatPhone, LOGO_MAX_BYTES } from "@/lib/company-rules";

/**
 * O perfil da empresa: os dados e o logo, e o acesso (link para outro
 * navegador, desconectar os outros, sair deste). /empresa/dados vem para cá.
 */
export const metadata: Metadata = { title: "Perfil da empresa", robots: { index: false } };

export default async function CompanyProfilePage() {
  await connection();
  const company = await companyOrSignup();
  const email = await currentAccountEmail();
  return (
    <PageShell>
      <PageHeader
        media={<CompanyLogo name={company.name} logoUrl={company.logoUrl} size="size-14 sm:size-16" />}
        eyebrow="Perfil da empresa"
        title={company.name}
        description="Os dados que aparecem nos pedidos e quem pode abrir esta área."
      />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel padding="lg" className="min-w-0">
          <SectionHeader title="Dados da empresa" description="Só o nome é obrigatório." />
          <CompanyForm
            logoMaxBytes={LOGO_MAX_BYTES}
            initial={{
              name: company.name,
              document: company.document ? formatCnpj(company.document) : "",
              contactEmail: company.contactEmail ?? "",
              contactPhone: company.contactPhone ? formatPhone(company.contactPhone) : "",
              defaultMarketplace: company.defaultMarketplace ?? "",
              logoUrl: company.logoUrl,
            }}
          />
        </Panel>

        <div id="acesso" className="scroll-mt-24">
          {email ? (
            <Panel as="aside" className="space-y-5">
              <SectionHeader title="Acesso à empresa" description="Use este e-mail e sua senha em qualquer aparelho." />
              <p className="break-all font-semibold text-ink">{email}</p>
              <ButtonLink href="/conta" variant="secondary">Trocar senha ou sair</ButtonLink>
            </Panel>
          ) : (
            <LegacyAccess />
          )}
        </div>
      </div>
    </PageShell>
  );
}

function LegacyAccess() {
  return (
    <Panel as="aside" className="space-y-6">
      <div>
        <SectionHeader
          title="Acesso"
          description="Sem senha: a área fica neste navegador. Para abrir em outro (o celular, o computador da loja), crie um link e abra lá."
        />
        <AccessLinkPanel />
        <p className={`mt-3 ${hintClass}`}>
          O link vale por 24 horas e quem tiver o link entra: mande só para quem é da empresa.
        </p>
      </div>

      <div className="space-y-3 border-t border-black/5 pt-5">
        <h3 className="text-sm font-bold text-ink">Outros navegadores</h3>
        <p className={bodyClass}>
          Perdeu um computador ou mandou o link para a pessoa errada? Desconecte todos os outros: só este continua.
        </p>
        <RevokeOthersButton />
      </div>

      <div className="space-y-3 border-t border-black/5 pt-5">
        <h3 className="text-sm font-bold text-ink">Este navegador</h3>
        <p className={bodyClass}>Sair não apaga nada. Para voltar, use um link criado em outro navegador da empresa.</p>
        <SignOutButton />
      </div>
    </Panel>
  );
}
