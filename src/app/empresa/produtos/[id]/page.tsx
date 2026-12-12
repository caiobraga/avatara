import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ArchiveProductButton } from "@/components/company/CompanyControls";
import { ProductForm } from "@/components/company/CompanyForms";
import { BackLink, ProductPhoto } from "@/components/company/Shell";
import {
  Badge,
  bodyClass,
  ButtonLink,
  EmptyState,
  Notice,
  PageHeader,
  PageShell,
  Panel,
  SectionHeader,
} from "@/components/kit";
import { Portrait } from "@/components/ui";
import { companyOrSignup } from "@/lib/company";
import { getCompanyProduct, orderableCreators } from "@/lib/company-data";
import { centsToField, PRODUCT_PHOTO_MAX_BYTES } from "@/lib/company-rules";
import { publicUrl } from "@/lib/media";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";

/**
 * Um produto do catálogo: escolher o avatar para pedir o vídeo (o pedido abre
 * com os dados do produto, /avatares/<id>?produto=<pid>), editar e arquivar.
 * Só produtos da empresa deste navegador (getCompanyProduct filtra pelo id dela).
 */
export const metadata: Metadata = { title: "Produto", robots: { index: false } };

export default async function ProductPage({ params, searchParams }: PageProps<"/empresa/produtos/[id]">) {
  await connection();
  const company = await companyOrSignup();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const product = await getCompanyProduct(company.id, id);
  if (!product) {
    return (
      <PageShell width="narrow">
        <BackLink href="/empresa/produtos">Produtos</BackLink>
        <EmptyState
          title="Este produto não está no catálogo da empresa"
          description="Ele pode ser de outra empresa, ou o link está incompleto."
          action={
            <ButtonLink href="/empresa/produtos" variant="secondary" size="sm">
              Ver os produtos
            </ButtonLink>
          }
        />
      </PageShell>
    );
  }
  const [creators, money] = await Promise.all([product.archived ? [] : orderableCreators(), moneyFormatter()]);
  const justCreated = sp.salvo === "1" && !product.archived;
  const photo = product.imageKey ? publicUrl(product.imageKey) : null;

  return (
    <PageShell>
      <div className="space-y-4">
        <BackLink href="/empresa/produtos">Produtos</BackLink>
        <PageHeader
          media={<ProductPhoto url={photo} name={product.name} className="size-16 shrink-0 rounded-2xl ring-1 ring-black/5 sm:size-20" />}
          eyebrow={MARKETPLACE_LABEL[product.marketplace]}
          title={product.name}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">{product.priceCents ? money.fmt(product.priceCents) : "Sem preço"}</span>
              {product.archived && <Badge tone="warning">Arquivado</Badge>}
              {!product.imageKey && <Badge>Sem foto</Badge>}
            </span>
          }
          actions={
            !product.archived ? (
              <ButtonLink href="#pedir" variant="brand">
                Pedir vídeo
              </ButtonLink>
            ) : undefined
          }
        />
      </div>

      {justCreated && (
        <Notice tone="success">
          <b className="font-semibold">✓ Produto criado.</b> Agora escolha o avatar logo abaixo para pedir o vídeo.
        </Notice>
      )}
      {product.archived && (
        <Notice tone="warning">
          Produto arquivado: não aparece no catálogo nem para pedir vídeos. Tire do arquivo para usar de novo.
        </Notice>
      )}

      {!product.archived && (
        <div id="pedir" className="scroll-mt-24">
          <Panel>
            <SectionHeader
              id="pedir-titulo"
              title="Pedir vídeo com este produto"
              description={`Escolha o avatar: o pedido abre com os dados do produto preenchidos${
                product.imageKey ? " e com a foto, pronta para o vídeo de corpo inteiro." : "."
              }`}
            />
            {!product.imageKey && (
              <div className="mb-5">
                <Notice tone="warning">
                  Para o vídeo de corpo inteiro (o avatar com o produto na mão), mande a{" "}
                  <a href="#dados" className="font-semibold underline">
                    foto do produto
                  </a>
                  .
                </Notice>
              </div>
            )}
            {creators.length === 0 ? (
              <EmptyState title="Nenhum avatar disponível agora" description="Volte mais tarde." />
            ) : (
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-5">
                {creators.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/avatares/${c.id}?produto=${product.id}`}
                      aria-label={`Pedir vídeo com ${c.name}`}
                      className="group relative block overflow-hidden rounded-3xl ring-1 ring-black/5 transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_40px_-20px_rgba(46,52,120,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2"
                    >
                      <Portrait src={c.imageUrl} alt="" className="aspect-[3/4]" />
                      <span className="absolute inset-x-0 bottom-0 grid gap-0.5 bg-gradient-to-t from-black/75 via-black/40 to-transparent px-3 pb-3 pt-10 text-white">
                        <span className="truncate text-sm font-semibold">{c.name}</span>
                        <span className="truncate text-[11px] text-white/75">{c.providers.join(" · ")}</span>
                      </span>
                      <span
                        aria-hidden
                        className="absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full bg-white/90 text-sm text-ink opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100"
                      >
                        →
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div id="dados" className="min-w-0 scroll-mt-24">
          <Panel padding="lg">
            <SectionHeader id="dados-titulo" title="Dados do produto" description="Mudanças valem para os próximos pedidos." />
            <ProductForm
              photoMaxBytes={PRODUCT_PHOTO_MAX_BYTES}
              initial={{
                id: product.id,
                name: product.name,
                details: product.details,
                price: centsToField(product.priceCents),
                url: product.url ?? "",
                marketplace: product.marketplace,
                imageUrl: photo,
                hasImage: Boolean(product.imageKey),
              }}
            />
          </Panel>
        </div>

        <Panel as="aside" className="space-y-3">
          <SectionHeader
            title={product.archived ? "Tirar do arquivo" : "Arquivar"}
            description={
              product.archived
                ? "O produto volta à lista e pode ser usado nos pedidos de novo."
                : "Tira o produto da lista sem apagar. Os pedidos feitos com ele continuam."
            }
          />
          <ArchiveProductButton productId={product.id} archived={product.archived} />
          <p className={`${bodyClass} border-t border-black/5 pt-4`}>
            Pedidos já feitos guardam uma cópia dos dados e da foto: editar aqui não muda nenhum vídeo pronto.
          </p>
        </Panel>
      </div>
    </PageShell>
  );
}
