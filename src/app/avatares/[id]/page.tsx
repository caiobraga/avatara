import type { Metadata, ResolvingMetadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { preconnect } from "react-dom";
import { IdleVideo } from "@/components/IdleVideo";
import { LiveOrderForm } from "@/components/LiveForms";
import { OrderForm } from "@/components/OrderForm";
import { OrderTabs } from "@/components/OrderTabs";
import {
  backLinkClass,
  Badge,
  bodyClass,
  eyebrowClass,
  hintClass,
  labelCapsClass,
  PageShell,
  Panel,
  SectionHeader,
  SummaryList,
  SummaryRow,
} from "@/components/kit";
import { JsonLd } from "@/components/JsonLd";
import { AiBadge, Portrait } from "@/components/ui";
import { orderPrefill } from "@/lib/company";
import { getCreator, hasLiveVideo } from "@/lib/market";
import { firstName } from "@/lib/names";
import { formatMinutes, LIVE_MINUTE_OPTIONS, quote } from "@/lib/pricing";
import { availableProviders, creatorProviders, providerChoice, providerMinuteCents } from "@/lib/providers";
import { tiktokShopConfigured } from "@/lib/tiktok-shop";
import { mercadoLivreConfigured } from "@/lib/mercado-livre";
import { moneyFormatter } from "@/lib/region";
import { FORBIDDEN_CATEGORIES } from "@/lib/script-schema";
import { SITE_NAME } from "@/lib/site";
import { creatorProfileJsonLd, profileImageUrl, withSentence } from "@/lib/structured-data";

/** De onde vêm os produtos da live: as lojas que este site conecta, ou digitados. */
function liveShopsText(): string {
  const shops = [tiktokShopConfigured() && "o TikTok Shop", mercadoLivreConfigured() && "o Mercado Livre"].filter(Boolean);
  return shops.length ? `Você conecta ${shops.join(" ou ")} ou digita os produtos` : "Você digita os produtos";
}

/** Os metadados e a página leem o mesmo criador: uma consulta só por requisição. */
const loadCreator = cache(getCreator);

/** O caminho público do perfil: o canonical e o JSON-LD usam o mesmo. */
const profilePath = (id: string) => `/avatares/${encodeURIComponent(id)}`;

export async function generateMetadata(
  { params }: PageProps<"/avatares/[id]">,
  parent: ResolvingMetadata,
): Promise<Metadata> {
  const { id } = await params;
  const c = await loadCreator(id);
  // Sem criador, ou com a licença pausada ou revogada, a página é um 404: fora dos buscadores.
  if (!c?.licenseActive) return { robots: { index: false } };
  const title = `${c.name} (${c.handle})`;
  const description = withSentence(
    c.bio,
    c.demo
      ? `Persona fictícia de demonstração: avatar de IA para vídeos de produto e lives no ${SITE_NAME}.`
      : `Avatar de IA de ${c.name}, licenciado pelo próprio criador para vídeos de produto e lives no ${SITE_NAME}.`,
  );
  const image = profileImageUrl(c.imageUrl);
  return {
    title,
    description,
    alternates: { canonical: profilePath(id) },
    // O openGraph da página troca o do layout inteiro: locale e siteName vão de novo.
    // Sem foto do criador, fica a imagem de prévia do site (a do layout).
    openGraph: {
      type: "profile",
      locale: "pt_BR",
      siteName: SITE_NAME,
      url: profilePath(id),
      title: `${title} · ${SITE_NAME}`,
      description,
      images: image ? [{ url: image, alt: `Avatar de ${c.name}` }] : ((await parent).openGraph?.images ?? []),
    },
  };
}

export default function CreatorPage({ params, searchParams }: PageProps<"/avatares/[id]">) {
  return (
    <PageShell>
      <Suspense fallback={<ProfileSkeleton />}>
        <Profile params={params} searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

function ProfileSkeleton() {
  return (
    <div className="grid gap-8 lg:grid-cols-[360px_minmax(0,1fr)]" aria-hidden>
      <div className="mx-auto aspect-[3/4] w-full max-w-sm animate-pulse rounded-[32px] bg-black/5 lg:max-w-none" />
      <div className="space-y-4">
        <div className="h-12 w-2/3 animate-pulse rounded-full bg-black/5" />
        <div className="h-5 w-full animate-pulse rounded-full bg-black/5" />
        <div className="h-48 animate-pulse rounded-[28px] bg-black/5" />
      </div>
    </div>
  );
}

/** Um parâmetro de busca simples (o primeiro, se vier repetido), com tamanho de id. */
const param = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.slice(0, 40) || undefined;

async function Profile({
  params,
  searchParams,
}: {
  params: PageProps<"/avatares/[id]">["params"];
  searchParams: PageProps<"/avatares/[id]">["searchParams"];
}) {
  await connection();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const c = await loadCreator(id);
  if (!c || !c.licenseActive) notFound();
  // A capa ou o retrato original vêm do R2 (outra origem): a conexão abre junto com o HTML.
  try {
    preconnect(new URL(c.coverImageUrl ?? c.imageUrl).origin);
  } catch {
    // retrato local (caminho relativo): mesma origem
  }
  // Um minuto de vídeo para uma loja: minuto de plataforma + licença do criador, pelo
  // provedor mais barato que grava agora (a Anam, quando o criador a deixa ligada).
  const ready = availableProviders(c);
  const headline = (ready.length ? ready : creatorProviders(c)).reduce((a, b) =>
    providerMinuteCents(b) < providerMinuteCents(a) ? b : a,
  );
  const minute = quote({
    minutes: 1,
    licenseMinuteCents: c.licenseMinuteCents,
    selfUse: false,
    minuteCents: providerMinuteCents(headline),
  });
  // "?produto=" (catálogo da empresa) ou "?pedido=" (Pedir de novo): orderPrefill confere o dono.
  const [money, initial] = await Promise.all([
    moneyFormatter(),
    orderPrefill({ companyProductId: param(query.produto), fromOrderId: param(query.pedido) }),
  ]);
  // Os provedores que o criador liberou e que gravam agora, com o minuto para a loja.
  // O Pix é em reais (brl); a tabela da página segue a moeda escolhida (fmt).
  const priced = availableProviders(c).map((p) => {
    const cents = quote({ minutes: 1, licenseMinuteCents: c.licenseMinuteCents, selfUse: false, minuteCents: providerMinuteCents(p) }).amountCents;
    return { choice: providerChoice(p, money.brl(cents)), shown: money.fmt(cents) };
  });
  const providers = priced.map((p) => p.choice);
  const liveOptions = LIVE_MINUTE_OPTIONS.map((m) => ({
    minutes: m,
    label: formatMinutes(m),
    price: money.brl(quote({ minutes: m, licenseMinuteCents: c.licenseMinuteCents, selfUse: false }).amountCents),
  }));

  const first = firstName(c.name);
  const liveOpen = hasLiveVideo(c) && creatorProviders(c).includes("anam");
  const videoOrder = (
    <div className="space-y-5">
      <p className={bodyClass}>
        {providers.length > 0
          ? "A IA escreve o roteiro agora. Você vê o roteiro antes de pagar, e o vídeo vertical fica pronto para postar."
          : // Sem o avatar realista, createOrder recusaria o pedido: não pedimos os dados à toa.
            "Este avatar ainda não pode gravar vídeos. Tente de novo mais tarde."}
      </p>
      {providers.length > 0 && <OrderForm creatorId={c.id} creatorName={c.name} providers={providers} initial={initial} />}
    </div>
  );
  const liveOrder = (
    <div className="space-y-5">
      <p className={bodyClass}>
        O mesmo minuto, ao vivo: o avatar apresenta os seus produtos e responde ao chat. {liveShopsText()}, põe no ar
        pelo OBS, numa plataforma que aceite live com avatar de IA, e só os minutos com o avatar no ar contam.
      </p>
      <LiveOrderForm creatorId={c.id} creatorName={c.name} options={liveOptions} />
    </div>
  );
  return (
    <div className="space-y-6">
      <JsonLd data={creatorProfileJsonLd(c, profilePath(id), providerMinuteCents(headline))} />
      <Link href="/#vitrine" className={backLinkClass}>
        <span aria-hidden>←</span> Vitrine
      </Link>
      <div className="grid items-start gap-8 lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-10">
        {/* Abaixo de lg o retrato fica com largura de celular, centralizado: sem ele empurrar o conteúdo para longe. */}
        <div className="mx-auto w-full max-w-sm space-y-4 lg:sticky lg:top-24 lg:mx-0 lg:max-w-none">
          <div className="relative overflow-hidden rounded-[32px] shadow-[0_24px_60px_-30px_rgba(46,52,120,0.55)] ring-1 ring-black/5">
            {c.coverImageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- capa escolhida pelo criador, no R2
              <img src={c.coverImageUrl} alt={`Capa de ${c.name}`} className="aspect-[3/4] w-full object-cover" />
            ) : (
              <>
                <Portrait
                  src={c.imageUrl}
                  alt={`Avatar de ${c.name}`}
                  backdrop={c.liveAvatar?.look?.backdrop}
                  loading="eager"
                  sizes="(min-width: 1024px) 360px, min(calc(100vw - 32px), 384px)"
                  className="aspect-[3/4] w-full"
                />
                {/* O vídeo parado por cima, só em tela larga e depois do load. */}
                {c.previewVideoUrl && (
                  <IdleVideo src={c.previewVideoUrl} poster={c.imageUrl} className="absolute inset-0 size-full object-cover object-top" />
                )}
              </>
            )}
            <AiBadge className="absolute left-3 top-3" />
          </div>
          <Link
            href={`/ao-vivo/${c.id}`}
            className="bg-brand flex h-12 items-center justify-center gap-2 rounded-full px-6 font-semibold text-white shadow-[0_8px_24px_-10px_rgba(76,92,232,0.7)] transition hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2"
          >
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-white" /> Conversar ao vivo com {first}
          </Link>
          <Panel padding="sm" className="space-y-2">
            <p className={labelCapsClass}>Licença do avatar</p>
            <p className={bodyClass}>
              Ativa desde <span className="tabular-nums">{new Date(c.consentAt).toLocaleDateString("pt-BR")}</span> (termos
              v{c.consentVersion}).
              {c.autoApprove
                ? " Este criador pré-aprova roteiros que passam na revisão."
                : " Este criador aprova cada roteiro antes do vídeo sair."}
            </p>
            {c.demo && (
              <p className="rounded-2xl bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 ring-1 ring-amber-200">
                Persona de demonstração: nome e estilo são fictícios; o rosto e a voz são de um avatar de banco licenciado
                pela Anam.
              </p>
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-8">
          <header className="space-y-4">
            <div className="space-y-2">
              <p className={eyebrowClass}>Avatar de IA licenciado</p>
              <h1 className="text-balance text-4xl font-black tracking-tight text-ink sm:text-5xl">{c.name}</h1>
              <p className="text-sm font-medium text-muted">{c.handle}</p>
            </div>
            <p className="max-w-2xl text-pretty text-lg leading-relaxed text-stone-700">{c.bio}</p>
            <div className="flex flex-wrap gap-2">
              {c.niches.map((n) => (
                <Badge key={n} className="capitalize">
                  {n}
                </Badge>
              ))}
            </div>
            <p className={`max-w-2xl ${bodyClass}`}>
              <span className="font-semibold text-ink">Jeito de falar:</span> {c.voiceStyle}
            </p>
          </header>

          <div className="grid gap-4 sm:grid-cols-2">
            <Panel className="flex flex-col gap-3">
              <p className={labelCapsClass}>
                {headline === "anam" ? "Por minuto de vídeo, gravado ou ao vivo" : "Por minuto de vídeo, a partir de"}
              </p>
              <p className="text-brand w-fit text-4xl font-black tracking-tight tabular-nums">{money.fmt(minute.amountCents)}</p>
              {money.converted && (
                <p className={hintClass}>
                  Cobrado em reais: <span className="tabular-nums">{money.brl(minute.amountCents)}</span> por Pix, cartão ou boleto
                </p>
              )}
              <p className={hintClass}>
                {money.fmt(providerMinuteCents(headline))} do minuto de plataforma + {money.fmt(c.licenseMinuteCents)} da
                licença de imagem, que vai inteira para {first}.
              </p>
              {providers.some((p) => p.id !== "anam") && (
                <div className="mt-1 border-t border-black/5 pt-3" aria-label="Preço por minuto de cada tipo de vídeo" role="group">
                  <SummaryList>
                    {priced.map(({ choice, shown }) => (
                      <SummaryRow key={choice.id} label={choice.label} value={`${shown}/min`} />
                    ))}
                  </SummaryList>
                </div>
              )}
            </Panel>
            <Panel className="flex flex-col gap-3">
              <p className={labelCapsClass}>Não divulga</p>
              {c.blockedCategories.length > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {c.blockedCategories.map((b) => (
                    <li key={b}>
                      <Badge tone="danger">{b}</Badge>
                    </li>
                  ))}
                </ul>
              )}
              <p className={bodyClass}>
                {c.blockedCategories.length > 0 ? "E nada das categorias proibidas para todos." : "Nada das categorias proibidas para todos."}
              </p>
              <details className="group mt-auto text-xs text-muted">
                <summary className="cursor-pointer font-medium text-stone-600 hover:text-ink">Proibidas para todos</summary>
                <ul className="mt-2 list-disc space-y-0.5 pl-4 leading-relaxed">
                  {FORBIDDEN_CATEGORIES.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </details>
            </Panel>
          </div>

          {/* Vídeo e live em abas: a live não fica escondida embaixo do formulário do vídeo. */}
          <Panel padding="lg">
            <SectionHeader title={<span className="text-2xl font-black tracking-tight">Contratar {first}</span>} />
            {liveOpen ? (
              <OrderTabs
                label={`O que contratar de ${first}`}
                initial={param(query.pedir)}
                tabs={[
                  { key: "video", label: "Pedir vídeo", hint: "Roteiro e vídeo pronto", content: videoOrder },
                  { key: "live", label: "Pedir live", hint: "O avatar ao vivo, com os seus produtos", content: liveOrder },
                ]}
              />
            ) : (
              videoOrder
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
