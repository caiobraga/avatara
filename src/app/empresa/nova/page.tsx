import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { CompanySignupForm } from "@/components/company/CompanyForms";
import { hintClass, PageHeader, PageShell, Panel } from "@/components/kit";
import { currentAccountEmail } from "@/lib/auth";
import { currentCompanyId } from "@/lib/company";
import { LOGO_MAX_BYTES } from "@/lib/company-rules";

export const metadata: Metadata = { title: "Criar a área da empresa", robots: { index: false } };

const PERKS = [
  { title: "Todos os vídeos juntos", text: "Pedidos da loja num lugar só, com o status de cada um." },
  { title: "Catálogo de produtos", text: "Cadastre uma vez e peça vídeos sem digitar tudo de novo." },
  { title: "Gasto do mês", text: "O total pago no mês, sem planilha." },
];

export default async function NewCompanyPage() {
  await connection();
  if (await currentCompanyId()) redirect("/empresa");
  const email = await currentAccountEmail();
  if (!email) redirect("/entrar?modo=criar&next=/empresa/nova");

  return (
    <PageShell width="narrow">
      <PageHeader
        eyebrow="Para lojas e marcas"
        title="Crie a área da sua empresa"
        description="Peça vídeos com avatares de criadores, guarde os produtos da loja e acompanhe tudo num painel."
      />

      <ul className="grid gap-3 sm:grid-cols-3">
        {PERKS.map((p) => (
          <li key={p.title} className="rounded-3xl bg-white/70 p-4 ring-1 ring-black/5">
            <p className="text-sm font-semibold text-ink">{p.title}</p>
            <p className={`mt-1 ${hintClass}`}>{p.text}</p>
          </li>
        ))}
      </ul>

      <Panel padding="lg">
        <CompanySignupForm logoMaxBytes={LOGO_MAX_BYTES} accountEmail={email} />
      </Panel>

      <p className={`text-center ${hintClass}`}>
        Para acessar a empresa em outro aparelho, entre com <strong className="break-all text-ink">{email}</strong> e sua senha.
      </p>
    </PageShell>
  );
}
