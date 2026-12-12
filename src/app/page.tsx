import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { cache, Suspense, type ReactNode } from "react";
import { Coverflow, type CoverItem } from "@/components/Coverflow";
import { JsonLd } from "@/components/JsonLd";
import { Faq, HowItWorks } from "@/components/Faq";
import { CountUp, Reveal } from "@/components/motion";
import { ProductTabs, type TabPanel } from "@/components/ProductTabs";
import { IdleVideo } from "@/components/IdleVideo";
import { AiBadge, backdropStyle, LiveBadge, Portrait } from "@/components/ui";
import type { Creator } from "@/db/schema";
import { CREATOR_SHARE_PERCENT, faqJsonLd, MIN_VIDEO_PRICE_CENTS } from "@/lib/faq";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import { listCreators } from "@/lib/market";
import { NICHES } from "@/lib/personas";
import { portraitSrcSet } from "@/lib/portrait";
import { ensureSeeded } from "@/lib/seed";
import { localAmount, moneyFormatter } from "@/lib/region";
import { absoluteUrl, pageAlternates, SITE_DESCRIPTION, SITE_NAME } from "@/lib/site";

/** Aba da seção de produtos: o rosto vem do influenciador do banco com este id. */
type TabConfig = Omit<TabPanel, "image" | "imageAlt" | "backdrop"> & { creatorId: string };

const TABS: TabConfig[] = [
  {
    key: "live",
    label: "Ao vivo",
    title: "Uma live que nunca para",
    text: "O público conversa com o avatar por texto ou voz. Ele responde em português, no jeito do criador, e mostra o produto na hora.",
    bullets: [
      "Resposta falada frase a frase, com legenda",
      "Cartão do produto com botão de compra",
      "Só fala o que está no anúncio: nada de promessa enganosa",
    ],
    creatorId: "demo-lubeleza",
    overlay: "live",
  },
  {
    key: "video",
    label: "Vídeo",
    title: "Vídeo de produto em minutos",
    text: "O lojista descreve o produto. A IA escreve o roteiro no estilo do criador e o vídeo vertical sai pronto para as lojas.",
    bullets: [
      "Roteiro com gancho de 3 segundos, legenda e hashtags",
      "Revisão automática de categorias proibidas",
      "Formato 9:16 para TikTok Shop, Shopee e Mercado Livre",
    ],
    creatorId: "demo-ninacasa",
    overlay: "video",
  },
  {
    key: "license",
    label: "Licença",
    title: "O criador manda no avatar",
    text: "Rosto e voz são do criador. Ele decide o preço, o que não divulga e aprova cada roteiro, e recebe 80% de cada vídeo no Pix.",
    bullets: [
      "Consentimento específico para rosto e voz (LGPD)",
      "Pausa a licença com um clique",
      "Registro de tudo o que o avatar disse",
    ],
    creatorId: "demo-rafatech",
    overlay: "license",
  },
];

const TRUST: { title: string; text: string }[] = [
  {
    title: "Consentimento",
    text: "O criador aceita termos específicos para rosto e voz (LGPD, dado biométrico) e pode revogar quando quiser.",
  },
  {
    title: "Aprovação",
    text: "Nenhum vídeo sai sem o criador aprovar o roteiro. A revisão por IA barra categorias proibidas e promessas enganosas.",
  },
  {
    title: "Transparência",
    text: "Selo “Avatar de IA” e #publi o tempo todo, como pede o guia de influenciadores do CONAR. Tudo o que o avatar fala fica registrado.",
  },
  {
    title: "Regras das plataformas",
    text: "O TikTok Shop não aceita voz de IA em LIVE. Por isso a sala ao vivo é no Avatara, e para as lojas vão vídeos identificados.",
  },
];

/** Largura de um cartão da vitrine: 2, 3 ou 4 colunas no max-w-6xl, com gap-4 e o px-4 da página. */
const VITRINE_SIZES = "(min-width: 1184px) 268px, (min-width: 1024px) 23vw, (min-width: 768px) 31vw, calc(50vw - 24px)";

const MARQUEE = ["TikTok Shop", "Shopee", "Mercado Livre", "Amazon", "Pix", "Português do Brasil", "Avatar de IA", "#publi", "Consentimento", "80% para o criador"];

// A vitrine filtrada (?nicho=…) é a mesma página: a canônica é sempre a home.
export const metadata: Metadata = { alternates: pageAlternates("/") };

/** Centavos como preço do schema.org ("149.00"). */
const schemaPrice = (cents: number) => (cents / 100).toFixed(2);

/**
 * Quem é o site, para os buscadores (schema.org): organização, site, o serviço
 * oferecido e as perguntas frequentes da página, ligados pelo @id.
 */
function homeJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": absoluteUrl("/#organization"),
        name: SITE_NAME,
        url: absoluteUrl("/"),
        logo: absoluteUrl("/favicon.ico"),
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "WebSite",
        "@id": absoluteUrl("/#website"),
        name: SITE_NAME,
        url: absoluteUrl("/"),
        inLanguage: "pt-BR",
        description: SITE_DESCRIPTION,
        publisher: { "@id": absoluteUrl("/#organization") },
      },
      {
        "@type": "Service",
        "@id": absoluteUrl("/#service"),
        name: "Avatares de IA de criadores para live commerce",
        serviceType: "Licenciamento de avatar de IA, live com avatar e vídeo de produto",
        description: SITE_DESCRIPTION,
        url: absoluteUrl("/"),
        provider: { "@id": absoluteUrl("/#organization") },
        areaServed: { "@type": "Country", name: "Brasil" },
        availableLanguage: "pt-BR",
        audience: [
          { "@type": "Audience", audienceType: "Criadores de conteúdo" },
          { "@type": "BusinessAudience", audienceType: "Lojistas do TikTok Shop, da Shopee e do Mercado Livre" },
        ],
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: "O que o avatar faz",
          itemListElement: [
            {
              "@type": "Offer",
              name: "Live com avatar de IA",
              description:
                "O público conversa com o avatar por texto ou voz, em português, no navegador. Ele responde no jeito do criador e mostra o produto na tela.",
              url: absoluteUrl("/ao-vivo/demo-lubeleza"),
            },
            {
              "@type": "AggregateOffer",
              name: "Vídeo de produto com avatar de IA",
              description:
                "Vídeo vertical 9:16 para TikTok Shop, Shopee e Mercado Livre, com roteiro aprovado pelo criador, selo de IA e #publi. Pago no Pix.",
              priceCurrency: "BRL",
              lowPrice: schemaPrice(MIN_VIDEO_PRICE_CENTS),
              url: absoluteUrl("/#vitrine"),
            },
            {
              "@type": "Offer",
              name: "Licença do avatar para criadores",
              description: `O criador licencia o próprio avatar com um vídeo de consentimento, define o preço e recebe ${CREATOR_SHARE_PERCENT}% de cada vídeo no Pix.`,
              url: absoluteUrl("/criador/novo"),
            },
          ],
        },
      },
      faqJsonLd(),
    ],
  };
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="w-full overflow-x-clip">
      <JsonLd data={homeJsonLd()} />
      {/* HERO: passa por baixo do menu transparente */}
      <section className="relative isolate -mt-16 overflow-hidden bg-ink pt-16 text-white">
        <div
          aria-hidden
          className="absolute inset-0 -z-10"
          style={{
            background:
              "radial-gradient(55% 55% at 78% 35%, rgba(130,87,240,0.5), transparent 62%), radial-gradient(45% 45% at 15% 85%, rgba(46,139,245,0.35), transparent 60%), radial-gradient(30% 30% at 50% 0%, rgba(174,228,237,0.18), transparent 70%)",
          }}
        />
        <div className="glass-blob animate-float absolute -left-24 bottom-0 -z-10 size-80" aria-hidden />
        <div className="glass-blob animate-float absolute -right-20 top-24 -z-10 size-56 [animation-delay:-4s]" aria-hidden />

        <div className="mx-auto grid w-full max-w-6xl items-center gap-12 px-4 pb-20 pt-14 lg:grid-cols-[1.15fr_1fr] lg:pb-28 lg:pt-20">
          <div>
            <p className="animate-fade-up text-sm font-medium tracking-wide text-white/60">
              Live commerce com avatares de criadores
            </p>
            <h1 className="mt-4 text-5xl font-extrabold leading-[1.02] tracking-[-0.015em] sm:text-7xl">
              <span className="animate-fade-up text-pearl-animated block [animation-delay:120ms]">Seu avatar vende.</span>{" "}
              <span className="animate-fade-up text-pearl-animated block [animation-delay:260ms]">Você recebe.</span>
            </h1>
            <p className="animate-fade-up mt-6 max-w-xl text-lg text-white/70 [animation-delay:420ms]">
              Criadores licenciam o próprio avatar de IA. Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam
              lives e vídeos. Cada uso é aprovado pelo criador, identificado como IA e pago no Pix.
            </p>
            <div className="animate-fade-up mt-8 flex flex-wrap gap-3 [animation-delay:560ms]">
              <Link
                href="/ao-vivo/demo-lubeleza"
                className="bg-brand rounded-full px-6 py-3 font-semibold text-white shadow-lg shadow-indigo-900/40 transition hover:-translate-y-0.5 hover:shadow-xl"
              >
                Entrar numa live agora
              </Link>
              <Link
                href="/criador/novo"
                className="rounded-full bg-white px-6 py-3 font-semibold text-ink transition hover:-translate-y-0.5"
              >
                Licenciar meu avatar
              </Link>
            </div>
            <p className="animate-fade-up mt-4 text-xs text-white/50 [animation-delay:680ms]">
              Funciona no navegador, sem instalar nada.
            </p>
          </div>

          <figure className="animate-fade-up relative mx-auto w-full max-w-sm [animation-delay:300ms]">
            <figcaption className="sr-only">
              Exemplo de live: o avatar de IA da Lu Beleza apresenta o Sérum Vitamina C 10% do TikTok Shop, e a criadora
              recebe 80% de cada vídeo.
            </figcaption>
            <div className="overflow-hidden rounded-[34px] shadow-2xl ring-1 ring-white/10">
              <Suspense fallback={<div className="aspect-[3/4] bg-gradient-to-b from-[#fbcfe8] to-[#ddd6fe]" />}>
                <HeroFace />
              </Suspense>
            </div>
            <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-xs font-semibold backdrop-blur">
              <span aria-hidden className="size-2 animate-pulse rounded-full bg-rose-500" /> AO VIVO · Lu Beleza
            </div>
            <AiBadge className="absolute right-4 top-4" />
            <div className="animate-bob absolute -bottom-6 left-2 flex items-center gap-3 rounded-2xl bg-white p-3 text-ink shadow-xl sm:-left-10">
              <span aria-hidden className="grid size-12 place-items-center rounded-xl bg-gradient-to-br from-orange-100 to-pink-100 text-2xl">
                🍊
              </span>
              <div>
                <p className="text-sm font-semibold">Sérum Vitamina C 10%</p>
                <p className="text-brand text-sm font-bold">
                  <Suspense fallback="R$ 49,90">
                    <HeroPrice cents={4990} />
                  </Suspense>{" "}
                  · TikTok Shop
                </p>
              </div>
            </div>
            <div className="animate-bob absolute bottom-24 right-2 rounded-2xl bg-black/40 px-3 py-2 text-xs backdrop-blur [animation-delay:-3s] sm:-right-10">
              <p className="text-white/70">Para a criadora</p>
              <p className="text-base font-bold">80% de cada vídeo</p>
            </div>
          </figure>
        </div>

        {/* faixa contínua */}
        <div className="relative border-t border-white/10 py-4">
          {/* Duas cópias iguais, cada uma com o espaço final (pr-10): -50% cai no início exato da segunda.
              O texto da faixa vem do CSS (data-label): no HTML, as palavras ficam só uma vez, na lista abaixo. */}
          <div
            aria-hidden
            className="flex w-max animate-marquee whitespace-nowrap text-sm font-medium text-white/50 hover:[animation-play-state:paused]"
          >
            {[...MARQUEE, ...MARQUEE].map((m, i) => (
              <span
                key={i}
                data-label={m}
                data-sep="✦"
                className="flex items-center gap-10 pr-10 before:content-[attr(data-label)] after:text-white/20 after:content-[attr(data-sep)]"
              />
            ))}
          </div>
          <ul className="sr-only" aria-label="Onde o Avatara funciona e o que ele garante">
            {MARQUEE.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* NÚMEROS */}
      <section className="mx-auto w-full max-w-6xl px-4 py-20">
        <Suspense fallback={<div className="h-[420px] animate-pulse rounded-[32px] bg-black/5" />}>
          <MarketNumbers />
        </Suspense>
      </section>

      {/* PRODUTOS */}
      <section className="relative mx-auto w-full max-w-6xl px-4 pb-20">
        <div className="glass-blob animate-float absolute -right-32 top-10 -z-10 size-72 opacity-40" aria-hidden />
        <Reveal>
          <h2 className="text-center text-4xl font-black tracking-tight sm:text-6xl">Três jeitos de o avatar trabalhar</h2>
          <p className="mx-auto mt-3 max-w-xl text-center text-muted">
            Da live ao vídeo, sempre com o criador no controle.
          </p>
        </Reveal>
        <Reveal delay={150} className="mt-10">
          <Suspense fallback={<div className="h-[600px]" />}>
            <TabsWithFaces />
          </Suspense>
        </Reveal>
      </section>

      {/* COMO FUNCIONA */}
      <HowItWorks />

      {/* VITRINE */}
      <section id="vitrine" className="relative scroll-mt-20 bg-gradient-to-b from-transparent via-white to-transparent py-20">
        <Suspense fallback={<div className="mx-auto h-[520px] max-w-6xl animate-pulse rounded-3xl bg-black/5" />}>
          <Showcase searchParams={searchParams} />
        </Suspense>
      </section>

      {/* CONFIANÇA */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-20">
        <Reveal>
          <div className="relative overflow-hidden rounded-[40px] bg-ink p-8 text-white sm:p-14">
            <div className="glass-blob animate-float absolute -bottom-24 -right-24 size-80 opacity-40" aria-hidden />
            <h2 className="max-w-2xl text-3xl font-black tracking-tight sm:text-5xl">
              Confiança aparece na tela, não só no contrato
            </h2>
            <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              {TRUST.map(({ title, text }, i) => (
                <Reveal key={title} delay={i * 120}>
                  <div className="h-full rounded-3xl bg-white/5 p-5 ring-1 ring-white/10 transition duration-300 hover:-translate-y-1 hover:bg-white/10">
                    <h3 className="font-semibold">{title}</h3>
                    <p className="mt-2 text-sm text-white/65">{text}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </Reveal>
      </section>

      {/* PERGUNTAS FREQUENTES */}
      <Faq />

      {/* CHAMADA FINAL */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-24">
        <Reveal>
          <div className="bg-brand relative overflow-hidden rounded-[40px] px-8 py-14 text-center text-white">
            <div className="glass-blob animate-float absolute -left-16 -top-16 size-60 opacity-50" aria-hidden />
            <h2 className="text-3xl font-black tracking-tight sm:text-5xl">Seu rosto já vende. Agora ele pode vender sozinho.</h2>
            <p className="mx-auto mt-3 max-w-xl text-white/80">
              Licencie seu avatar em minutos, com o seu preço e as suas regras.
            </p>
            <Link href="/criador/novo" className="mt-8 inline-block rounded-full bg-white px-7 py-3 font-semibold text-ink transition hover:-translate-y-0.5">
              Licenciar meu avatar
            </Link>
          </div>
        </Reveal>
      </section>
    </main>
  );
}

/**
 * Influenciadores da home, lidos uma vez por requisição (cache do React):
 * o hero, as abas e a vitrine dividem a mesma checagem do seed e o mesmo SELECT.
 * Fica no cache por requisição, nunca numa promise do módulo: no Workers, a E/S
 * de uma requisição não pode ser reaproveitada por outra.
 */
const homeCreators = cache(async (): Promise<Creator[]> => {
  await ensureSeeded().catch((err) => console.error(JSON.stringify({ event: "seed.failed", error: String(err) })));
  return listCreators();
});

function backdropOf(c: Creator): [string, string] {
  return c.liveAvatar?.look?.backdrop ?? DEFAULT_LOOK.backdrop;
}

/** Largura do rosto do hero na tela: a coluna tem max-w-sm (384 px) e o px-4 da página. */
const HERO_SIZES = "(min-width: 416px) 384px, calc(100vw - 32px)";

/**
 * Rosto da influenciadora em destaque no hero: o retrato, que é o maior elemento
 * da tela e vem com prioridade alta, e o vídeo parado por cima só em tela larga,
 * depois do load (IdleVideo).
 */
async function HeroFace() {
  await connection();
  const all = await homeCreators().catch(() => []);
  const c = all.find((x) => x.id === "demo-lubeleza");
  const src = c?.imageUrl ?? PLACEHOLDER_PORTRAIT;
  const srcSet = portraitSrcSet(src);
  return (
    <div className="relative aspect-[3/4] overflow-hidden" style={backdropStyle(c ? backdropOf(c) : DEFAULT_LOOK.backdrop)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
      <img
        src={src}
        srcSet={srcSet}
        sizes={srcSet ? HERO_SIZES : undefined}
        alt="Avatar de IA da Lu Beleza"
        fetchPriority="high"
        decoding="async"
        className="animate-breathe absolute inset-0 size-full object-cover"
      />
      {c?.previewVideoUrl && (
        <IdleVideo src={c.previewVideoUrl} poster={src} className="animate-breathe absolute inset-0 size-full object-cover" />
      )}
    </div>
  );
}

/** As abas mostram os rostos reais dos influenciadores do banco. */
async function TabsWithFaces() {
  await connection();
  const all = await homeCreators().catch(() => []);
  const byId = new Map(all.map((c) => [c.id, c]));
  // Rosto e fundo vêm do influenciador, com a mesma regra do HeroFace.
  const tabs: TabPanel[] = TABS.map(({ creatorId, ...t }) => {
    const c = byId.get(creatorId);
    return {
      ...t,
      image: c?.imageUrl ?? PLACEHOLDER_PORTRAIT,
      imageAlt: c ? `Avatar de IA de ${c.name} na tela do celular` : "Avatar de IA na tela do celular",
      backdrop: c ? backdropOf(c) : DEFAULT_LOOK.backdrop,
    };
  });
  return <ProductTabs tabs={tabs} />;
}

const SOURCE_CLS = "inline-flex rounded-full px-2.5 py-1 text-[11px] font-medium";

/** Cartão pequeno de número do mercado, com a fonte embaixo. */
function StatCard({
  tag,
  value,
  caption,
  source,
  delay,
}: {
  tag: string;
  value: ReactNode;
  caption: string;
  source: string;
  delay: number;
}) {
  return (
    <Reveal delay={delay}>
      <div className="card-sheen flex h-full flex-col justify-between rounded-[28px] p-4 ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 sm:rounded-[32px] sm:p-6">
        <span className={`${SOURCE_CLS} w-fit bg-white text-foreground/70 ring-1 ring-black/5`}>{tag}</span>
        <div>
          <p className="text-brand mt-6 whitespace-nowrap text-2xl font-black tracking-tight sm:text-4xl">{value}</p>
          <p className="mt-2 text-sm text-foreground/75">{caption}</p>
          <p className="mt-3 text-[11px] text-muted">{source}</p>
        </div>
      </div>
    </Reveal>
  );
}

/**
 * Números do mercado, todos na moeda de quem visita (câmbio do dia), em
 * mosaico: o caso chinês em destaque, os números do Brasil ao lado.
 */
async function MarketNumbers() {
  await connection();
  const [china, voice] = await Promise.all([localAmount(55_000_000, "CNY"), localAmount(22_000_000, "USD")]);
  return (
    <div>
      <Reveal>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-brand text-sm font-semibold uppercase tracking-widest">O mercado</p>
            <h2 className="mt-2 max-w-2xl text-4xl font-black tracking-tight sm:text-5xl">
              Na China já é rotina. No Brasil, está só começando.
            </h2>
          </div>
          <p className="text-xs text-muted">Valores na sua moeda, pelo câmbio do dia.</p>
        </div>
      </Reveal>

      <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4 md:grid-rows-2">
        <Reveal className="col-span-2 md:row-span-2">
          <div className="relative flex h-full min-h-[300px] flex-col justify-between overflow-hidden rounded-[32px] bg-ink p-8 text-white">
            <div
              aria-hidden
              className="absolute inset-0"
              style={{
                background:
                  "radial-gradient(60% 60% at 85% 15%, rgba(130,87,240,0.55), transparent 60%), radial-gradient(50% 50% at 10% 100%, rgba(46,139,245,0.35), transparent 60%)",
              }}
            />
            <div className="glass-blob animate-float absolute -right-10 -top-10 size-44 opacity-60" aria-hidden />
            <span className={`${SOURCE_CLS} relative w-fit bg-white/10 text-white/80 ring-1 ring-white/15`}>
              China · gêmeo digital
            </span>
            <div className="relative">
              <p className="text-pearl whitespace-nowrap text-5xl font-black tracking-tight sm:text-7xl">
                <CountUp to={china.value} currency={china.currency} locale={china.locale} />
              </p>
              <p className="mt-3 max-w-md text-lg text-white/75">
                vendidos em pouco mais de 6 horas pelo avatar de um influenciador chinês, mais do que a live do próprio
                influenciador.
              </p>
              <p className="mt-4 text-xs text-white/60">Fonte: CNBC, jun. 2025 (¥ 55 milhões)</p>
            </div>
          </div>
        </Reveal>

        <StatCard
          tag="Brasil · TikTok Shop"
          value={<CountUp to={102} prefix="×" />}
          caption="vendas diárias no primeiro ano no país"
          source="Fonte: TikTok, mai. 2026"
          delay={100}
        />

        <StatCard
          tag="Licença de voz"
          value={<CountUp to={voice.value} currency={voice.currency} locale={voice.locale} />}
          caption="já pagos a criadores que licenciam a própria voz"
          source="Fonte: ElevenLabs, 2026 (US$ 22 milhões)"
          delay={180}
        />

        <Reveal delay={260} className="col-span-2">
          <div className="card-sheen flex h-full flex-col justify-between gap-5 rounded-[32px] p-6 ring-1 ring-black/5 sm:flex-row sm:items-end">
            <div>
              <span className={`${SOURCE_CLS} bg-white text-foreground/70 ring-1 ring-black/5`}>Criadores no Brasil</span>
              <p className="text-brand mt-6 text-5xl font-black tracking-tight">
                <CountUp to={22} suffix="%" />
              </p>
              <p className="mt-2 text-sm text-foreground/75">ganham dinheiro com o que criam</p>
              <p className="mt-3 text-[11px] text-muted">Fonte: Favikon/People2Biz, 2025</p>
            </div>
            {/* 50 pontinhos, 11 acesos: 22% */}
            <div className="grid grid-cols-10 gap-1.5 self-center" aria-hidden>
              {Array.from({ length: 50 }, (_, i) => (
                <span key={i} className={`size-2.5 rounded-full ${i < 11 ? "bg-brand" : "bg-black/10"}`} />
              ))}
            </div>
          </div>
        </Reveal>
      </div>
    </div>
  );
}

async function HeroPrice({ cents }: { cents: number }) {
  await connection();
  const money = await moneyFormatter();
  return <>{money.fmt(cents)}</>;
}

async function Showcase({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const niche = typeof params.nicho === "string" ? params.nicho : undefined;
  let all: Creator[];
  try {
    all = await homeCreators();
  } catch (err) {
    // Uma falha do D1 tira só a vitrine do ar, não a home inteira.
    console.error(JSON.stringify({ event: "showcase.failed", error: String(err) }));
    return (
      <p className="card-sheen mx-auto max-w-6xl rounded-3xl p-8 text-center text-muted ring-1 ring-black/5">
        Não conseguimos carregar a vitrine agora.{" "}
        <Link href="/" className="font-semibold underline">
          Tentar de novo
        </Link>
      </p>
    );
  }
  const money = await moneyFormatter();
  const list = niche ? all.filter((c) => c.niches.includes(niche)) : all;

  if (all.length === 0) {
    return (
      <div className="card-sheen mx-auto max-w-6xl rounded-3xl p-8 text-center ring-1 ring-black/5">
        <p className="text-muted">A vitrine está vazia.</p>
        {/* A nova visita roda o ensureSeeded de novo. */}
        <Link href="/" className="bg-brand mt-3 inline-block rounded-full px-5 py-2.5 font-semibold text-white">
          Tentar de novo
        </Link>
      </div>
    );
  }

  const cover: CoverItem[] = all.map((c) => ({
    id: c.id,
    name: c.name,
    handle: c.handle,
    imageUrl: c.imageUrl,
    backdrop: backdropOf(c),
    niches: c.niches,
    price: `${money.fmt(c.priceCents)}/vídeo`,
    bio: c.bio,
  }));

  return (
    <div className="space-y-16">
      <div className="mx-auto w-full max-w-6xl px-4">
        <Reveal>
          <h2 className="text-center text-4xl font-black tracking-tight sm:text-6xl">Avatares ao vivo agora</h2>
          <p className="mt-3 text-center text-muted">Entre numa sala e converse, ou contrate um vídeo.</p>
        </Reveal>
        <Reveal delay={120} className="mt-10">
          <Coverflow items={cover} />
        </Reveal>
      </div>

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto text-2xl font-extrabold tracking-tight">Todos os avatares</h2>
          <nav aria-label="Filtrar por nicho" className="flex flex-wrap gap-1 text-sm">
            <Link
              href="/#vitrine"
              scroll={false}
              aria-current={!niche ? "page" : undefined}
              className={`rounded-full px-3 py-1.5 font-medium transition ${!niche ? "bg-brand text-white" : "bg-white ring-1 ring-black/10 hover:ring-black/25"}`}
            >
              Todos
            </Link>
            {NICHES.map((n) => (
              <Link
                key={n}
                href={`/?nicho=${encodeURIComponent(n)}#vitrine`}
                scroll={false}
                aria-current={niche === n ? "page" : undefined}
                className={`rounded-full px-3 py-1.5 font-medium capitalize transition ${
                  niche === n ? "bg-brand text-white" : "bg-white ring-1 ring-black/10 hover:ring-black/25"
                }`}
              >
                {n}
              </Link>
            ))}
          </nav>
        </div>
        {list.length === 0 ? (
          <p className="card-sheen rounded-3xl p-8 text-center text-muted ring-1 ring-black/5">Nenhum avatar neste nicho ainda.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
            {list.map((c, i) => (
              <Reveal as="li" key={c.id} delay={Math.min(i, 4) * 80}>
                <div className="group overflow-hidden rounded-3xl bg-white ring-1 ring-black/5 transition duration-300 hover:-translate-y-1.5 hover:shadow-[0_24px_60px_-28px_rgba(46,52,120,0.5)]">
                  {/* Fora do Tab e do leitor de tela: o "Conversar" abaixo é o link acessível para a sala. */}
                  <Link href={`/ao-vivo/${c.id}`} tabIndex={-1} aria-hidden className="relative block overflow-hidden">
                    <Portrait
                      src={c.imageUrl}
                      alt={`Avatar de IA de ${c.name}`}
                      backdrop={backdropOf(c)}
                      sizes={VITRINE_SIZES}
                      className="aspect-[3/4] transition duration-700 ease-out-expo group-hover:scale-[1.05]"
                    />
                    <LiveBadge className="absolute left-2 top-2" />
                    <AiBadge className="absolute bottom-2 left-2" />
                  </Link>
                  <div className="p-3">
                    <h3 className="font-semibold leading-tight">{c.name}</h3>
                    <p className="text-xs text-muted">{c.handle}</p>
                    <p className="mt-1 text-xs font-semibold text-brand-2">{money.fmt(c.priceCents)}/vídeo</p>
                    <div className="mt-3 flex gap-1.5">
                      <Link href={`/ao-vivo/${c.id}`} className="bg-brand flex-1 rounded-full py-1.5 text-center text-xs font-semibold text-white">
                        Conversar
                      </Link>
                      <Link
                        href={`/avatares/${c.id}`}
                        className="flex-1 rounded-full bg-background py-1.5 text-center text-xs font-semibold ring-1 ring-black/10 transition hover:ring-black/25"
                      >
                        Contratar
                      </Link>
                    </div>
                  </div>
                </div>
              </Reveal>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
