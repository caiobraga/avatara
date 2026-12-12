import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { cache, Suspense, type ReactNode } from "react";
import { Coverflow, type CoverItem } from "@/components/Coverflow";
import { HomeHero } from "@/components/HomeHero";
import { CurrencyPicker } from "@/components/CurrencyPicker";
import { FaqSection } from "@/components/Faq";
import { CountUp, Reveal } from "@/components/motion";
import { ProductTabs, type TabPanel } from "@/components/ProductTabs";
import { AiBadge, LiveBadge, Portrait } from "@/components/ui";
import type { Creator } from "@/db/schema";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import { listCreators } from "@/lib/market";
import { NICHES } from "@/lib/personas";
import { ensureSeeded } from "@/lib/seed";
import { CURRENCIES } from "@/lib/currency";
import { getRegion, localAmount, moneyFormatter } from "@/lib/region";
import { quote } from "@/lib/pricing";
import { availableProviders, creatorProviders, providerMinuteCents } from "@/lib/providers";
import { siteFaqs } from "@/lib/geo";

/** O título fica o padrão do layout; o canonical é só da home (o ?nicho= aponta para cá). */
export const metadata: Metadata = { alternates: { canonical: "/" } };

/**
 * Um minuto de vídeo para uma loja: minuto de plataforma + licença do criador,
 * pelo provedor mais barato que o criador liberou e que grava agora (o da Anam, quase sempre).
 */
const minutePrice = (c: Creator) =>
  quote({
    minutes: 1,
    licenseMinuteCents: c.licenseMinuteCents,
    selfUse: false,
    // O mais barato que grava agora; sem nenhum pronto, o mais barato liberado (a vitrine mostra o preço igual).
    minuteCents: Math.min(...(availableProviders(c).length ? availableProviders(c) : creatorProviders(c)).map(providerMinuteCents)),
  }).amountCents;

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
    text: "Rosto e voz são do criador. Ele define quanto cobra por minuto de vídeo e o que não divulga, aprova os roteiros e fica com a licença inteira.",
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
    text: "Nenhum roteiro sai sem a regra do criador: ele aprova um a um ou pré-aprova o que passa na revisão por IA, que barra categorias proibidas e promessas enganosas.",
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

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="w-full overflow-x-clip">
      <HomeHero />

      {/* NÚMEROS */}
      <section className="mx-auto w-full max-w-6xl px-4 py-20">
        <Suspense fallback={<div className="h-[420px] animate-pulse rounded-[32px] bg-black/5" />}>
          <MarketNumbers />
        </Suspense>
      </section>

      {/* PRODUTOS */}
      <section className="relative mx-auto w-full max-w-6xl px-4 pb-20">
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

      {/* VITRINE */}
      <section id="vitrine" className="relative scroll-mt-20 py-20">
        <Suspense fallback={<div className="mx-auto h-[520px] max-w-6xl animate-pulse rounded-3xl bg-black/5" />}>
          <Showcase searchParams={searchParams} />
        </Suspense>
      </section>

      {/* CONFIANÇA */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-20">
        <Reveal>
          <div className="relative overflow-hidden rounded-[40px] bg-ink p-8 text-white sm:p-14">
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

      {/* PERGUNTAS FREQUENTES: fora de Suspense, o texto vai no primeiro HTML. siteFaqs() lê o preço do ambiente na requisição. */}
      <FaqSection faqs={siteFaqs()} />

      {/* CHAMADA FINAL */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-24">
        <Reveal>
          <div className="bg-brand relative overflow-hidden rounded-[40px] px-8 py-14 text-center text-white">
            <h2 className="text-3xl font-black tracking-tight sm:text-5xl">Seu rosto já vende. Agora ele pode vender sozinho.</h2>
            <p className="mx-auto mt-3 max-w-xl text-white/80">
              Licencie seu avatar em minutos, com o seu preço e as suas regras.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/criador/novo" className="inline-block rounded-full bg-white px-7 py-3 font-semibold text-ink transition hover:-translate-y-0.5">
                Licenciar meu avatar
              </Link>
              <Link href="/#vitrine" className="inline-block rounded-full px-7 py-3 font-semibold text-white ring-1 ring-white/60 transition hover:-translate-y-0.5 hover:bg-white/10">
                Contratar um vídeo
              </Link>
            </div>
          </div>
        </Reveal>
      </section>
    </main>
  );
}

/**
 * Influenciadores da home, lidos uma vez por requisição (cache do React):
 * as abas e a vitrine dividem a mesma checagem do seed e o mesmo SELECT.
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

/** As abas mostram os rostos reais dos influenciadores do banco. */
async function TabsWithFaces() {
  await connection();
  const all = await homeCreators().catch(() => []);
  const byId = new Map(all.map((c) => [c.id, c]));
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
/** A fonte de um número da home: o nome que aparece e o endereço da publicação original. */
type Source = { label: string; href: string };

/** "Fonte: …" com link para a publicação original, para quem lê (e quem cita) conferir o número. */
function SourceLink({ label, href }: Source) {
  return (
    <>
      Fonte:{" "}
      <a href={href} target="_blank" rel="noopener" className="underline decoration-current/40 underline-offset-2 hover:decoration-current">
        {label}
      </a>
    </>
  );
}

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
  source: Source;
  delay: number;
}) {
  return (
    <Reveal delay={delay}>
      <div className="card-sheen flex h-full flex-col justify-between rounded-[28px] p-4 ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 sm:rounded-[32px] sm:p-6">
        <span className={`${SOURCE_CLS} w-fit bg-white text-foreground/70 ring-1 ring-black/5`}>{tag}</span>
        <div>
          <p className="text-brand mt-6 whitespace-nowrap text-2xl font-black tracking-tight sm:text-4xl">{value}</p>
          <p className="mt-2 text-sm text-foreground/75">{caption}</p>
          <p className="mt-3 text-[11px] text-muted">
            <SourceLink {...source} />
          </p>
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
  const [china, voice, region] = await Promise.all([
    localAmount(55_000_000, "CNY"),
    localAmount(22_000_000, "USD"),
    getRegion(),
  ]);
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
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-xs text-muted">Valores na sua moeda, pelo câmbio do dia.</p>
            <CurrencyPicker current={region.currency} options={CURRENCIES} />
          </div>
        </div>
      </Reveal>

      <div className="mt-10 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-4 md:grid-rows-2">
        <Reveal className="col-span-2 md:row-span-2">
          <div className="relative flex h-full min-h-[300px] flex-col justify-between overflow-hidden rounded-[32px] bg-ink p-8 text-white">
            <span className={`${SOURCE_CLS} relative w-fit bg-white/10 text-white/80 ring-1 ring-white/15`}>
              China · gêmeo digital
            </span>
            <div className="relative">
              <p className="text-white whitespace-nowrap text-5xl font-black tracking-tight sm:text-7xl">
                <CountUp to={china.value} currency={china.currency} locale={china.locale} />
              </p>
              <p className="mt-3 max-w-md text-lg text-white/75">
                vendidos em mais de 6 horas pelos avatares de IA de um influenciador chinês e do seu parceiro de live, com
                mais pedidos do que a live feita por ele mesmo.
              </p>
              <p className="mt-4 text-xs text-white/60">
                <SourceLink
                  label="CNBC, jun. 2025 (¥ 55 milhões)"
                  href="https://www.cnbc.com/2025/06/19/ai-humans-in-china-just-proved-they-are-better-influencers.html"
                />
              </p>
            </div>
          </div>
        </Reveal>

        <StatCard
          tag="Brasil · TikTok Shop"
          value={<CountUp to={102} prefix="×" />}
          caption="no valor médio vendido por dia, no primeiro ano no país"
          source={{
            label: "TikTok, jun. 2026",
            href: "https://newsroom.tiktok.com/tiktok-shop-cresce-102-vezes-em-seu-primeiro-ano-no-brasil?lang=pt-BR",
          }}
          delay={100}
        />

        <StatCard
          tag="Licença de voz"
          value={<CountUp to={voice.value} currency={voice.currency} locale={voice.locale} />}
          caption="já pagos a criadores que licenciam a própria voz"
          source={{
            label: "ElevenLabs, 2026 (US$ 22 milhões)",
            href: "https://elevenlabs.io/blog/22-million-earned-by-voice-creators-on-elevenlabs",
          }}
          delay={180}
        />

        <Reveal delay={260} className="col-span-2">
          <div className="card-sheen flex h-full flex-col justify-between gap-5 rounded-[32px] p-6 ring-1 ring-black/5 sm:flex-row sm:items-end">
            <div>
              <span className={`${SOURCE_CLS} bg-white text-foreground/70 ring-1 ring-black/5`}>Criadores no Brasil</span>
              <p className="text-brand mt-6 text-5xl font-black tracking-tight">
                <CountUp to={22} suffix="%" />
              </p>
              <p className="mt-2 text-sm text-foreground/75">dos 200 maiores criadores do país ganham dinheiro com o que criam</p>
              <p className="mt-3 text-[11px] text-muted">
                <SourceLink
                  label="Favikon/People2Biz, 2025"
                  href="https://www.favikon.com/resources/analysis-of-the-creator-economy-in-brazil"
                />
              </p>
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
    price: `${money.fmt(minutePrice(c))}/min`,
    bio: c.bio,
    demo: c.demo,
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
          <h3 className="mr-auto text-2xl font-extrabold tracking-tight">Todos os avatares</h3>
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
                      alt={`Avatar de ${c.name}`}
                      backdrop={backdropOf(c)}
                      sizes={VITRINE_SIZES}
                      className="aspect-[3/4] transition duration-700 ease-out-expo group-hover:scale-[1.05]"
                    />
                    <LiveBadge className="absolute left-2 top-2" />
                    <AiBadge className="absolute bottom-2 left-2" />
                  </Link>
                  <div className="p-3">
                    <p className="font-semibold leading-tight">{c.name}</p>
                    <p className="text-xs text-muted">{c.handle}</p>
                    {c.demo && <p className="text-[11px] font-medium text-muted">Persona de demonstração</p>}
                    <p className="mt-1 text-xs font-semibold text-brand-2">{money.fmt(minutePrice(c))}/min de vídeo</p>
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
