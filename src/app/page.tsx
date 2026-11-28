import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { seedAction } from "./actions";
import { Coverflow, type CoverItem } from "@/components/Coverflow";
import { CountUp, Reveal } from "@/components/motion";
import { ProductTabs, type TabPanel } from "@/components/ProductTabs";
import { AiBadge, Portrait } from "@/components/ui";
import type { Creator } from "@/db/schema";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import { getCreator, listCreators } from "@/lib/market";
import { NICHES } from "@/lib/personas";
import { ensureSeeded } from "@/lib/seed";
import { localAmount, moneyFormatter } from "@/lib/region";

const TABS: TabPanel[] = [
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
    image: "demo-lubeleza",
    backdrop: ["#fbcfe8", "#ddd6fe"],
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
    image: "demo-ninacasa",
    backdrop: ["#ffe8cc", "#fff3bf"],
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
    image: "demo-rafatech",
    backdrop: ["#a5d8ff", "#c5f6fa"],
    overlay: "license",
  },
];

const MARQUEE = ["TikTok Shop", "Shopee", "Mercado Livre", "Amazon", "Pix", "Português do Brasil", "Avatar de IA", "#publi", "Consentimento", "80% para o criador"];

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="w-full overflow-x-clip">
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
              <span className="animate-fade-up text-pearl-animated block [animation-delay:120ms]">Seu avatar vende.</span>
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

          <div className="animate-fade-up relative mx-auto w-full max-w-sm [animation-delay:300ms]">
            <div className="overflow-hidden rounded-[34px] shadow-2xl ring-1 ring-white/10">
              <Suspense fallback={<div className="aspect-[3/4] bg-gradient-to-b from-[#fbcfe8] to-[#ddd6fe]" />}>
                <HeroFace />
              </Suspense>
            </div>
            <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-xs font-semibold backdrop-blur">
              <span className="size-2 animate-pulse rounded-full bg-rose-500" /> AO VIVO · Lu Beleza
            </div>
            <AiBadge className="absolute right-4 top-4" />
            <div className="animate-bob absolute -bottom-6 left-2 flex items-center gap-3 rounded-2xl bg-white p-3 text-ink shadow-xl sm:-left-10">
              <span className="grid size-12 place-items-center rounded-xl bg-gradient-to-br from-orange-100 to-pink-100 text-2xl">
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
          </div>
        </div>

        {/* faixa contínua */}
        <div className="relative border-t border-white/10 py-4">
          <div className="flex w-max animate-marquee gap-10 whitespace-nowrap text-sm font-medium text-white/50">
            {[...MARQUEE, ...MARQUEE].map((m, i) => (
              <span key={i} className="flex items-center gap-10">
                {m} <span className="text-white/20">✦</span>
              </span>
            ))}
          </div>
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
              {[
                ["Consentimento", "O criador aceita termos específicos para rosto e voz (LGPD, dado biométrico) e pode revogar quando quiser."],
                ["Aprovação", "Nenhum vídeo sai sem o criador aprovar o roteiro. A revisão por IA barra categorias proibidas e promessas enganosas."],
                ["Transparência", "Selo “Avatar de IA” e #publi o tempo todo, como pede o guia de influenciadores do CONAR. Tudo o que o avatar fala fica registrado."],
                ["Regras das plataformas", "O TikTok Shop não aceita voz de IA em LIVE. Por isso a sala ao vivo é no Avatara, e para as lojas vão vídeos identificados."],
              ].map(([t, d], i) => (
                <Reveal key={t} delay={i * 120}>
                  <div className="h-full rounded-3xl bg-white/5 p-5 ring-1 ring-white/10 transition duration-300 hover:-translate-y-1 hover:bg-white/10">
                    <p className="font-semibold">{t}</p>
                    <p className="mt-2 text-sm text-white/65">{d}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </Reveal>
      </section>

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

/** Rosto (vídeo parado ou retrato) da influenciadora em destaque no hero. */
async function HeroFace() {
  await connection();
  await ensureSeeded().catch(() => undefined);
  const c = await getCreator("demo-lubeleza").catch(() => null);
  const backdrop: [string, string] = ["#fbcfe8", "#ddd6fe"];
  if (c?.previewVideoUrl) {
    return (
      <div className="relative aspect-[3/4]" style={{ background: `linear-gradient(170deg, ${backdrop[0]}, ${backdrop[1]})` }}>
        <video src={c.previewVideoUrl} poster={c.imageUrl} autoPlay muted loop playsInline className="animate-breathe absolute inset-0 size-full object-cover" />
      </div>
    );
  }
  return (
    <Portrait src={c?.imageUrl ?? PLACEHOLDER_PORTRAIT} alt="Avatar da Lu Beleza" backdrop={backdrop} className="animate-breathe aspect-[3/4]" />
  );
}

/** As abas mostram os rostos reais dos influenciadores do banco (o campo image guarda o id). */
async function TabsWithFaces() {
  await connection();
  const faces = await Promise.all(TABS.map((t) => getCreator(t.image).catch(() => null)));
  const tabs = TABS.map((t, i) => ({ ...t, image: faces[i]?.imageUrl ?? PLACEHOLDER_PORTRAIT }));
  return <ProductTabs tabs={tabs} />;
}

/**
 * Números do mercado, todos na moeda de quem visita (câmbio do dia), em
 * mosaico: o caso chinês em destaque, os números do Brasil ao lado.
 */
async function MarketNumbers() {
  await connection();
  const [china, voice] = await Promise.all([localAmount(55_000_000, "CNY"), localAmount(22_000_000, "USD")]);
  const sourceCls = "inline-flex rounded-full px-2.5 py-1 text-[11px] font-medium";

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
            <span className={`${sourceCls} relative w-fit bg-white/10 text-white/80 ring-1 ring-white/15`}>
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
              <p className="mt-4 text-xs text-white/45">Fonte: CNBC, jun. 2025 (¥ 55 milhões)</p>
            </div>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="card-sheen flex h-full flex-col justify-between rounded-[28px] p-4 ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 sm:rounded-[32px] sm:p-6">
            <span className={`${sourceCls} w-fit bg-white text-foreground/70 ring-1 ring-black/5`}>Brasil · TikTok Shop</span>
            <div>
              <p className="text-brand mt-6 whitespace-nowrap text-2xl font-black tracking-tight sm:text-4xl">
                <CountUp to={102} prefix="×" />
              </p>
              <p className="mt-2 text-sm text-foreground/75">vendas diárias no primeiro ano no país</p>
              <p className="mt-3 text-[11px] text-muted">Fonte: TikTok, mai. 2026</p>
            </div>
          </div>
        </Reveal>

        <Reveal delay={180}>
          <div className="card-sheen flex h-full flex-col justify-between rounded-[28px] p-4 ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 sm:rounded-[32px] sm:p-6">
            <span className={`${sourceCls} w-fit bg-white text-foreground/70 ring-1 ring-black/5`}>Licença de voz</span>
            <div>
              <p className="text-brand mt-6 whitespace-nowrap text-2xl font-black tracking-tight sm:text-4xl">
                <CountUp to={voice.value} currency={voice.currency} locale={voice.locale} />
              </p>
              <p className="mt-2 text-sm text-foreground/75">já pagos a criadores que licenciam a própria voz</p>
              <p className="mt-3 text-[11px] text-muted">Fonte: ElevenLabs, 2026 (US$ 22 milhões)</p>
            </div>
          </div>
        </Reveal>

        <Reveal delay={260} className="col-span-2">
          <div className="card-sheen flex h-full flex-col justify-between gap-5 rounded-[32px] p-6 ring-1 ring-black/5 sm:flex-row sm:items-end">
            <div>
              <span className={`${sourceCls} bg-white text-foreground/70 ring-1 ring-black/5`}>Criadores no Brasil</span>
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

function backdropOf(c: Creator): [string, string] {
  return c.liveAvatar?.look?.backdrop ?? DEFAULT_LOOK.backdrop;
}

async function Showcase({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const niche = typeof params.nicho === "string" ? params.nicho : undefined;
  await ensureSeeded().catch((err) => console.error(JSON.stringify({ event: "seed.failed", error: String(err) })));
  const [all, money] = await Promise.all([listCreators(), moneyFormatter()]);
  const list = niche ? all.filter((c) => c.niches.includes(niche)) : all;

  if (all.length === 0) {
    return (
      <div className="card-sheen mx-auto max-w-6xl rounded-3xl p-8 text-center ring-1 ring-black/5">
        <p className="text-muted">A vitrine está vazia.</p>
        <form action={seedAction} className="mt-3">
          <button className="bg-brand rounded-full px-5 py-2.5 font-semibold text-white">Carregar avatares de demonstração</button>
        </form>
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
          <h3 className="mr-auto text-2xl font-extrabold tracking-tight">Todos os avatares</h3>
          <nav className="flex flex-wrap gap-1 text-sm">
            <Link
              href="/#vitrine"
              scroll={false}
              className={`rounded-full px-3 py-1.5 font-medium transition ${!niche ? "bg-brand text-white" : "bg-white ring-1 ring-black/10 hover:ring-black/25"}`}
            >
              Todos
            </Link>
            {NICHES.map((n) => (
              <Link
                key={n}
                href={`/?nicho=${encodeURIComponent(n)}#vitrine`}
                scroll={false}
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
              <Reveal as="li" key={c.id} delay={i * 80}>
                <div className="group overflow-hidden rounded-3xl bg-white ring-1 ring-black/5 transition duration-300 hover:-translate-y-1.5 hover:shadow-[0_24px_60px_-28px_rgba(46,52,120,0.5)]">
                  <Link href={`/ao-vivo/${c.id}`} className="relative block overflow-hidden">
                    <Portrait
                      src={c.imageUrl}
                      alt={`Avatar de ${c.name}`}
                      backdrop={backdropOf(c)}
                      className="aspect-[3/4] transition duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.05]"
                    />
                    <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                      <span className="size-1.5 animate-pulse rounded-full bg-white" /> ao vivo
                    </span>
                    <AiBadge className="absolute bottom-2 left-2" />
                  </Link>
                  <div className="p-3">
                    <p className="font-semibold leading-tight">{c.name}</p>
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
