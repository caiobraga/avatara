import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { seedAction } from "./actions";
import { AiBadge, Portrait } from "@/components/ui";
import type { Creator } from "@/db/schema";
import { listCreators } from "@/lib/market";
import { formatBRL } from "@/lib/money";
import { NICHES } from "@/lib/personas";

const STATS = [
  {
    value: "¥ 55 mi",
    label: "vendidos em pouco mais de 6 horas pelo gêmeo digital de um influenciador chinês",
    source: "CNBC, jun. 2025",
  },
  {
    value: "×102",
    label: "crescimento do GMV diário do TikTok Shop no primeiro ano no Brasil",
    source: "TikTok, mai. 2026",
  },
  {
    value: "US$ 22 mi",
    label: "já pagos a criadores que licenciam a própria voz (o mesmo modelo, para voz)",
    source: "ElevenLabs, 2026",
  },
  {
    value: "22%",
    label: "dos criadores brasileiros ganham dinheiro com conteúdo",
    source: "Favikon/People2Biz, 2025",
  },
];

const PRODUCTS = [
  {
    tag: "Ao vivo",
    title: "Sala ao vivo com o avatar",
    text: "O público conversa com o avatar por texto ou voz. Ele responde em português, com a voz e o jeito do criador, e mostra o cartão do produto na hora.",
  },
  {
    tag: "Vídeo",
    title: "Vídeo de produto sob demanda",
    text: "O lojista descreve o produto, a IA escreve o roteiro no estilo do criador e o vídeo vertical sai pronto para TikTok Shop, Shopee e Mercado Livre.",
  },
  {
    tag: "Licença",
    title: "O criador manda no avatar",
    text: "Consentimento explícito, aprovação de cada roteiro, categorias proibidas, botão para pausar a licença e 80% de cada vídeo, no Pix.",
  },
];

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="w-full overflow-x-clip">
      {/* HERO */}
      <section className="relative isolate overflow-hidden bg-ink text-white">
        <div
          aria-hidden
          className="absolute inset-0 -z-10"
          style={{
            background:
              "radial-gradient(60% 60% at 75% 30%, rgba(130,87,240,0.45), transparent 60%), radial-gradient(50% 50% at 20% 80%, rgba(46,139,245,0.35), transparent 60%)",
          }}
        />
        <div className="glass-blob animate-float absolute -left-24 bottom-10 -z-10 size-72" aria-hidden />
        <div className="mx-auto grid w-full max-w-6xl items-center gap-10 px-4 pb-16 pt-14 lg:grid-cols-[1.15fr_1fr] lg:pb-24 lg:pt-20">
          <div>
            <p className="text-sm font-medium tracking-wide text-white/60">Live commerce com avatares de criadores</p>
            <h1 className="text-pearl mt-4 text-5xl font-extrabold leading-[1.02] tracking-[-0.01em] sm:text-7xl">
              Seu avatar vende. Você recebe.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-white/70">
              Criadores licenciam o próprio avatar de IA. Lojistas do TikTok Shop, da Shopee e do Mercado Livre
              contratam lives e vídeos. Cada uso é aprovado pelo criador, identificado como IA e pago no Pix.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                href="/ao-vivo/demo-lubeleza"
                className="bg-brand rounded-full px-6 py-3 font-semibold text-white shadow-lg shadow-indigo-900/40"
              >
                Entrar numa live agora
              </Link>
              <Link href="/criador/novo" className="rounded-full bg-white px-6 py-3 font-semibold text-ink">
                Licenciar meu avatar
              </Link>
            </div>
            <p className="mt-4 text-xs text-white/50">
              Funciona no navegador, sem instalar nada. Use fone ou aumente o volume.
            </p>
          </div>

          <div className="relative mx-auto w-full max-w-sm">
            <Portrait
              src="/avatars/lubeleza.png"
              alt="Avatar da Lu Beleza"
              backdrop={["#fbcfe8", "#ddd6fe"]}
              className="aspect-[3/4] rounded-[32px] shadow-2xl ring-1 ring-white/10"
            />
            <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-black/50 px-3 py-1.5 text-xs font-semibold backdrop-blur">
              <span className="size-2 animate-pulse rounded-full bg-rose-500" /> AO VIVO · Lu Beleza
            </div>
            <AiBadge className="absolute right-4 top-4" />
            <div className="absolute -bottom-6 left-2 flex items-center gap-3 rounded-2xl bg-white p-3 text-ink shadow-xl sm:-left-10">
              <span className="grid size-12 place-items-center rounded-xl bg-gradient-to-br from-orange-100 to-pink-100 text-2xl">
                🍊
              </span>
              <div>
                <p className="text-sm font-semibold">Sérum Vitamina C 10%</p>
                <p className="text-brand text-sm font-bold">R$ 49,90 · TikTok Shop</p>
              </div>
            </div>
            <div className="absolute bottom-20 right-2 rounded-2xl bg-black/40 px-3 py-2 text-xs backdrop-blur sm:-right-10">
              <p className="text-white/70">Para a criadora</p>
              <p className="text-base font-bold">80% de cada vídeo</p>
            </div>
          </div>
        </div>
      </section>

      {/* NÚMEROS */}
      <section className="mx-auto w-full max-w-6xl px-4 py-14">
        <p className="text-center text-sm text-muted">
          Na China já é rotina. No Brasil, o live commerce acabou de explodir.
        </p>
        <dl className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STATS.map((s) => (
            <div key={s.value} className="card-sheen rounded-3xl p-5 ring-1 ring-black/5">
              <dt className="text-brand text-4xl font-extrabold tracking-tight">{s.value}</dt>
              <dd className="mt-2 text-sm text-foreground/80">{s.label}</dd>
              <dd className="mt-2 text-[11px] text-muted">Fonte: {s.source}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* PRODUTOS */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-14">
        <h2 className="text-center text-4xl font-black tracking-tight sm:text-5xl">Três jeitos de o avatar trabalhar</h2>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {PRODUCTS.map((p, i) => (
            <div key={p.tag} className="card-sheen relative overflow-hidden rounded-3xl p-6 ring-1 ring-black/5">
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  i === 0 ? "bg-brand text-white" : "bg-white ring-1 ring-black/10"
                }`}
              >
                {p.tag}
              </span>
              <h3 className="mt-5 text-2xl font-bold tracking-tight">{p.title}</h3>
              <p className="mt-2 text-foreground/70">{p.text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* VITRINE */}
      <section id="vitrine" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-16">
        <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-black/5" />}>
          <Showcase searchParams={searchParams} />
        </Suspense>
      </section>

      {/* CONFIANÇA */}
      <section className="mx-auto w-full max-w-6xl px-4 pb-20">
        <div className="rounded-[36px] bg-ink p-8 text-white sm:p-12">
          <h2 className="text-3xl font-black tracking-tight sm:text-4xl">
            Confiança aparece na tela, não só no contrato
          </h2>
          <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {[
              [
                "Consentimento",
                "O criador aceita termos específicos para rosto e voz (LGPD, dado biométrico) e pode revogar quando quiser.",
              ],
              [
                "Aprovação",
                "Nenhum vídeo sai sem o criador aprovar o roteiro. A revisão por IA barra categorias proibidas e promessas enganosas.",
              ],
              [
                "Transparência",
                "Selo “Avatar de IA” e #publi o tempo todo, como pede o guia de influenciadores do CONAR. Tudo o que o avatar fala fica registrado.",
              ],
              [
                "Regras das plataformas",
                "O TikTok Shop não aceita voz de IA em LIVE. Por isso a sala ao vivo é no Avatara, e para as lojas vão vídeos identificados.",
              ],
            ].map(([t, d]) => (
              <div key={t} className="rounded-3xl bg-white/5 p-5 ring-1 ring-white/10">
                <p className="font-semibold">{t}</p>
                <p className="mt-2 text-sm text-white/65">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

function backdropOf(c: Creator): [string, string] | undefined {
  return c.liveAvatar?.look?.backdrop;
}

async function Showcase({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const niche = typeof params.nicho === "string" ? params.nicho : undefined;
  const list = await listCreators(niche);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h2 className="text-4xl font-black tracking-tight">Avatares ao vivo agora</h2>
          <p className="mt-1 text-muted">Entre numa sala e converse, ou contrate um vídeo.</p>
        </div>
        <nav className="flex flex-wrap gap-1 text-sm">
          <Link
            href="/#vitrine"
            scroll={false}
            className={`rounded-full px-3 py-1.5 font-medium ${!niche ? "bg-brand text-white" : "bg-white ring-1 ring-black/10"}`}
          >
            Todos
          </Link>
          {NICHES.map((n) => (
            <Link
              key={n}
              href={`/?nicho=${encodeURIComponent(n)}#vitrine`}
              scroll={false}
              className={`rounded-full px-3 py-1.5 font-medium capitalize ${
                niche === n ? "bg-brand text-white" : "bg-white ring-1 ring-black/10"
              }`}
            >
              {n}
            </Link>
          ))}
        </nav>
      </div>

      {list.length === 0 ? (
        <div className="card-sheen rounded-3xl p-8 text-center ring-1 ring-black/5">
          <p className="text-muted">{niche ? "Nenhum avatar neste nicho ainda." : "A vitrine está vazia."}</p>
          {!niche && (
            <form action={seedAction} className="mt-3">
              <button className="bg-brand rounded-full px-5 py-2.5 font-semibold text-white">
                Carregar avatares de demonstração
              </button>
            </form>
          )}
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-5">
          {list.map((c) => (
            <li
              key={c.id}
              className="group overflow-hidden rounded-3xl bg-white ring-1 ring-black/5 transition hover:-translate-y-1 hover:shadow-xl"
            >
              <Link href={`/ao-vivo/${c.id}`} className="relative block">
                <Portrait src={c.imageUrl} alt={`Avatar de ${c.name}`} backdrop={backdropOf(c)} className="aspect-[3/4]" />
                <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                  <span className="size-1.5 animate-pulse rounded-full bg-white" /> ao vivo
                </span>
                <AiBadge className="absolute bottom-2 left-2" />
              </Link>
              <div className="p-3">
                <p className="font-semibold leading-tight">{c.name}</p>
                <p className="text-xs text-muted">{c.handle}</p>
                <p className="mt-1 truncate text-xs capitalize text-muted">{c.niches.join(" · ")}</p>
                <div className="mt-3 flex gap-1.5">
                  <Link
                    href={`/ao-vivo/${c.id}`}
                    className="bg-brand flex-1 rounded-full py-1.5 text-center text-xs font-semibold text-white"
                  >
                    Conversar
                  </Link>
                  <Link
                    href={`/avatares/${c.id}`}
                    className="flex-1 rounded-full bg-background py-1.5 text-center text-xs font-semibold ring-1 ring-black/10"
                    title={`Contratar um vídeo por ${formatBRL(c.priceCents)}`}
                  >
                    Contratar
                  </Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
