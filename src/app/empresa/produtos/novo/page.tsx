import type { Metadata } from "next";
import { connection } from "next/server";
import { ProductForm } from "@/components/company/CompanyForms";
import { BackLink } from "@/components/company/Shell";
import { ButtonLink, EmptyState, PageHeader, PageShell, Panel } from "@/components/kit";
import { companyOrSignup } from "@/lib/company";
import { activeProductCount } from "@/lib/company-data";
import { MAX_ACTIVE_PRODUCTS, PRODUCT_PHOTO_MAX_BYTES } from "@/lib/company-rules";

/** Cadastrar um produto no catálogo. Depois de salvar, a página do produto pede o avatar. */
export const metadata: Metadata = { title: "Novo produto", robots: { index: false } };

export default async function NewProductPage() {
  await connection();
  const company = await companyOrSignup();
  const full = (await activeProductCount(company.id)) >= MAX_ACTIVE_PRODUCTS;
  return (
    <PageShell width="narrow">
      <div className="space-y-4">
        <BackLink href="/empresa/produtos">Produtos</BackLink>
        <PageHeader
          eyebrow={company.name}
          title="Novo produto"
          description="O roteiro do avatar sai destes dados: quanto mais claro, melhor o vídeo."
        />
      </div>
      {full ? (
        <EmptyState
          title={`O catálogo chegou a ${MAX_ACTIVE_PRODUCTS} produtos ativos`}
          description="Arquive algum produto para cadastrar outro."
          action={
            <ButtonLink href="/empresa/produtos" variant="secondary" size="sm">
              Ver os produtos
            </ButtonLink>
          }
        />
      ) : (
        <Panel padding="lg">
          <ProductForm defaultMarketplace={company.defaultMarketplace ?? undefined} photoMaxBytes={PRODUCT_PHOTO_MAX_BYTES} />
        </Panel>
      )}
    </PageShell>
  );
}
