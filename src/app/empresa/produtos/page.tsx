import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { ProductPhoto } from "@/components/company/Shell";
import {
  Badge,
  buttonClass,
  ButtonLink,
  EmptyState,
  hintClass,
  inputClass,
  PageHeader,
  PageShell,
  Panel,
} from "@/components/kit";
import { companyOrSignup } from "@/lib/company";
import { listCompanyProducts } from "@/lib/company-data";
import { fold, MAX_ACTIVE_PRODUCTS } from "@/lib/company-rules";
import { publicUrl } from "@/lib/media";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";

/**
 * O catálogo da empresa: busca e "mostrar os arquivados" na URL (?busca=&arquivados=1),
 * em cartões com a foto. Cada produto abre a página dele, com o pedido de vídeo.
 */
export const metadata: Metadata = { title: "Produtos da empresa", robots: { index: false } };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2";

export default async function CompanyProductsPage({ searchParams }: PageProps<"/empresa/produtos">) {
  await connection();
  const company = await companyOrSignup();
  const params = await searchParams;
  const q = one(params.busca).trim().slice(0, 80);
  const showArchived = one(params.arquivados) === "1";
  const [all, money] = await Promise.all([listCompanyProducts(company.id, { archived: true }), moneyFormatter()]);
  const active = all.filter((p) => !p.archived).length;
  const archivedCount = all.length - active;
  const needle = fold(q);
  const list = all.filter((p) => (showArchived || !p.archived) && (!needle || fold(p.name).includes(needle)));
  const toggleHref = (() => {
    const sp = new URLSearchParams();
    if (q) sp.set("busca", q);
    if (!showArchived) sp.set("arquivados", "1");
    const s = sp.toString();
    return s ? `/empresa/produtos?${s}` : "/empresa/produtos";
  })();
  const canCreate = active < MAX_ACTIVE_PRODUCTS;

  return (
    <PageShell>
      <PageHeader
        eyebrow={company.name}
        title="Produtos"
        description="Cadastre uma vez e peça vídeos com o produto sem digitar tudo de novo."
        actions={
          canCreate ? (
            <ButtonLink href="/empresa/produtos/novo" variant="brand">
              Novo produto
            </ButtonLink>
          ) : undefined
        }
      />

      {all.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <form method="get" action="/empresa/produtos" role="search" className="flex w-full gap-2 sm:w-auto">
            {showArchived && <input type="hidden" name="arquivados" value="1" />}
            <label className="min-w-0 flex-1 sm:w-80 sm:flex-none">
              <span className="sr-only">Buscar produto</span>
              <input
                type="search"
                name="busca"
                defaultValue={q}
                maxLength={80}
                placeholder="Buscar pelo nome"
                className={inputClass}
              />
            </label>
            <button type="submit" className={buttonClass("primary")}>
              Buscar
            </button>
          </form>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className={`${hintClass} tabular-nums`}>
              {active} de {MAX_ACTIVE_PRODUCTS} ativos
              {archivedCount > 0 && ` · ${archivedCount} arquivado${archivedCount === 1 ? "" : "s"}`}
            </p>
            {archivedCount > 0 && (
              <ButtonLink href={toggleHref} variant="ghost" size="sm" aria-pressed={showArchived}>
                {showArchived ? "Esconder os arquivados" : "Mostrar os arquivados"}
              </ButtonLink>
            )}
          </div>
        </div>
      )}

      {all.length === 0 ? (
        <EmptyState
          title="O catálogo está vazio"
          description="Cadastre o primeiro produto: nome, preço, detalhes e a foto que o avatar segura no vídeo."
          action={
            <ButtonLink href="/empresa/produtos/novo" variant="brand" size="sm">
              Cadastrar o primeiro produto
            </ButtonLink>
          }
        />
      ) : list.length === 0 && !q ? (
        <EmptyState
          title="Nenhum produto ativo"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <ButtonLink href="/empresa/produtos/novo" variant="brand" size="sm">
                Cadastrar um produto
              </ButtonLink>
              <ButtonLink href={toggleHref} variant="secondary" size="sm">
                Ver os arquivados
              </ButtonLink>
            </div>
          }
        />
      ) : list.length === 0 ? (
        <EmptyState
          title={`Nenhum produto com "${q}"`}
          action={
            <ButtonLink href="/empresa/produtos" variant="secondary" size="sm">
              Ver todos os produtos
            </ButtonLink>
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-4 min-[480px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {list.map((p) => (
            <li key={p.id}>
              <Panel as="article" padding="sm" className={`flex h-full flex-col gap-4 ${p.archived ? "opacity-70" : ""}`}>
                <Link href={`/empresa/produtos/${p.id}`} className={`group grid gap-3 rounded-3xl ${focusRing}`}>
                  <ProductPhoto
                    url={p.imageKey ? publicUrl(p.imageKey) : null}
                    name={p.name}
                    className="aspect-[4/3] rounded-3xl ring-1 ring-black/5"
                  >
                    <span className="absolute left-3 top-3 flex flex-wrap gap-1.5">
                      <Badge>{MARKETPLACE_LABEL[p.marketplace]}</Badge>
                      {p.archived && <Badge tone="warning">Arquivado</Badge>}
                    </span>
                  </ProductPhoto>
                  <div className="min-w-0 space-y-1 px-1">
                    <h2 className="line-clamp-2 font-semibold leading-snug text-ink group-hover:underline">{p.name}</h2>
                    <p className={`${hintClass} tabular-nums`}>
                      {p.priceCents ? money.fmt(p.priceCents) : "Sem preço"}
                      {!p.imageKey && " · sem foto"}
                    </p>
                  </div>
                </Link>
                <div className="mt-auto flex gap-2 px-1 pb-1">
                  {!p.archived && (
                    <ButtonLink href={`/empresa/produtos/${p.id}#pedir`} size="sm" className="flex-1">
                      Pedir vídeo
                    </ButtonLink>
                  )}
                  <ButtonLink
                    href={`/empresa/produtos/${p.id}#dados`}
                    variant="secondary"
                    size="sm"
                    className={p.archived ? "flex-1" : ""}
                    aria-label={`Editar ${p.name}`}
                  >
                    Editar
                  </ButtonLink>
                </div>
              </Panel>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
