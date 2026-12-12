import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { IdleVideo } from "@/components/IdleVideo";
import { JsonLd } from "@/components/JsonLd";
import { OrderForm } from "@/components/OrderForm";
import { AiBadge, Card, Portrait } from "@/components/ui";
import { getCreator, hasLiveVideo } from "@/lib/market";
import { platformFeeBps, splitAmount } from "@/lib/money";
import { firstName } from "@/lib/names";
import { moneyFormatter } from "@/lib/region";
import { AI_DISCLOSURE, FORBIDDEN_CATEGORIES } from "@/lib/script-schema";
import { absoluteUrl, creatorMetadata, SITE_NAME, videoOffer } from "@/lib/site";

/** Os metadados e a página leem o mesmo criador: uma consulta só por requisição. */
const loadCreator = cache(getCreator);

export async function generateMetadata({ params }: PageProps<"/avatares/[id]">): Promise<Metadata> {
  const c = await loadCreator((await params).id);
  return c?.licenseActive ? creatorMetadata(c, `/avatares/${c.id}`, `${c.name} (${c.handle})`) : {};
}

export default function CreatorPage({ params }: PageProps<"/avatares/[id]">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense fallback={<div className="h-[600px] animate-pulse rounded-3xl bg-stone-200/60" />}>
        <Profile params={params} />
      </Suspense>
    </main>
  );
}

async function Profile({ params }: { params: PageProps<"/avatares/[id]">["params"] }) {
  await connection();
  const { id } = await params;
  const c = await loadCreator(id);
  if (!c || !c.licenseActive) notFound();
  const { creatorShareCents } = splitAmount(c.priceCents, platformFeeBps());
  const money = await moneyFormatter();
  const first = firstName(c.name);
  const canOrder = hasLiveVideo(c);

  // O texto vem antes do retrato no HTML (o h1 abre o artigo para leitores e buscadores);
  // `order-first` mantém o retrato à esquerda (em cima no celular), como antes.
  return (
    <article className="grid gap-6 lg:grid-cols-[360px_1fr]">
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "ProfilePage",
          url: absoluteUrl(`/avatares/${c.id}`),
          isPartOf: { "@type": "WebSite", name: SITE_NAME, url: absoluteUrl("/") },
          mainEntity: {
            "@type": "Person",
            name: c.name,
            alternateName: c.handle,
            description: c.bio,
            image: absoluteUrl(c.imageUrl),
            knowsAbout: c.niches,
            makesOffer: videoOffer(c, canOrder),
          },
        }}
      />
      <div className="space-y-6">
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight">{c.name}</h1>
          <p className="text-stone-500">{c.handle}</p>
          <p className="mt-3 text-lg">{c.bio}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-stone-500">Nichos:</span>
            <ul className="flex flex-wrap gap-2">
              {c.niches.map((n) => (
                <li key={n} className="rounded-full bg-white px-3 py-1 capitalize ring-1 ring-black/10">
                  {n}
                </li>
              ))}
            </ul>
          </div>
          <p className="mt-4 text-sm text-stone-600">
            <b>Jeito de falar:</b> {c.voiceStyle}
          </p>
          <p className="mt-2 text-sm text-stone-600">
            <b>Avatar de IA:</b> o rosto e a voz de {first} aqui são gerados por IA, e cada vídeo sai identificado
            como publicidade com o aviso “{AI_DISCLOSURE}”.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Card>
            <h2 className="text-sm font-normal text-stone-500">Preço por vídeo</h2>
            <p className="text-3xl font-extrabold">{money.fmt(c.priceCents)}</p>
            {money.converted ? (
              <p className="text-xs text-muted">Cobrado em reais: {money.brl(c.priceCents)} por Pix</p>
            ) : (
              <p className="text-xs text-muted">Pagamento por Pix</p>
            )}
            <p className="text-xs text-stone-500">{money.fmt(creatorShareCents)} vão para {first}</p>
          </Card>
          <Card className="text-sm">
            <h2 className="font-semibold">Não divulga</h2>
            <p className="mt-1 text-stone-600">
              {[...c.blockedCategories, "nada das categorias proibidas para todos"].join(" · ")}
            </p>
            <details className="mt-2 text-xs text-stone-500">
              <summary className="cursor-pointer">Proibidas para todos</summary>
              <ul className="mt-1 list-disc pl-4">
                {FORBIDDEN_CATEGORIES.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </details>
            <p className="mt-2 text-xs text-stone-500">
              Fora dessas categorias, a IA aceita o produto e tira do roteiro as promessas enganosas.
            </p>
          </Card>
        </div>

        <Card>
          <h2 className="mb-1 text-xl font-semibold">Contratar um vídeo</h2>
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-stone-600">
            <li>Você conta qual é o produto e onde ele é vendido.</li>
            <li>A IA escreve o roteiro no jeito de {first} e barra produtos proibidos e promessas enganosas.</li>
            <li>Você vê o roteiro e paga {money.brl(c.priceCents)} por Pix.</li>
            <li>
              {c.autoApprove
                ? `O roteiro que passa na revisão já está pré-aprovado por ${first}.`
                : `${first} aprova o roteiro antes do vídeo sair.`}
            </li>
            <li>O vídeo vertical fica pronto na página do seu pedido.</li>
          </ol>
          {canOrder ? (
            <>
              <p className="mb-4 text-sm text-stone-500">
                A IA escreve o roteiro agora. Você vê o roteiro antes de pagar.
              </p>
              <OrderForm creatorId={c.id} creatorName={c.name} />
            </>
          ) : (
            // Sem o avatar realista, createOrder recusaria o pedido: não pedimos os dados à toa.
            <p className="text-sm text-stone-500">Este avatar ainda não pode gravar vídeos. Tente de novo mais tarde.</p>
          )}
        </Card>
      </div>

      <div className="order-first space-y-4">
        <div className="relative overflow-hidden rounded-3xl ring-1 ring-black/5">
          <Portrait
            src={c.imageUrl}
            alt={`Retrato do avatar de IA de ${c.name}`}
            backdrop={c.liveAvatar?.look?.backdrop}
            loading="eager"
            sizes="(min-width: 1024px) 360px, calc(100vw - 32px)"
            className="aspect-[3/4] w-full"
          />
          {/* O vídeo parado por cima, só em tela larga e depois do load: o retrato embaixo já descreve a pessoa. */}
          {c.previewVideoUrl && (
            <IdleVideo src={c.previewVideoUrl} poster={c.imageUrl} className="absolute inset-0 size-full object-cover object-top" />
          )}
          <AiBadge className="absolute left-3 top-3" />
        </div>
        <Link href={`/ao-vivo/${c.id}`} className="bg-brand block rounded-full py-3 text-center font-semibold text-white">
          Conversar ao vivo com {first}
        </Link>
        <Card className="space-y-2 text-sm">
          <h2 className="font-semibold">Licença do avatar</h2>
          <p className="text-stone-600">
            Ativa desde {new Date(c.consentAt).toLocaleDateString("pt-BR")} (termos v{c.consentVersion}).
            {c.autoApprove
              ? " Este criador pré-aprova roteiros que passam na revisão."
              : " Este criador aprova cada roteiro antes do vídeo sair."}
          </p>
          {c.demo && (
            <p className="rounded-xl bg-amber-50 p-2 text-xs text-amber-800">
              Persona de demonstração: nome e estilo são fictícios; o rosto e a voz são de um avatar de banco
              licenciado pela Anam.
            </p>
          )}
        </Card>
      </div>
    </article>
  );
}
