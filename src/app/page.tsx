import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { seedAction } from "./actions";
import { AiBadge } from "@/components/ui";
import { listCreators } from "@/lib/market";
import { formatBRL } from "@/lib/money";
import { isEmpty, NICHES } from "@/lib/seed";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8 space-y-10">
      <section className="grid gap-6 lg:grid-cols-[1.3fr_1fr] lg:items-end">
        <div>
          <p className="text-sm font-semibold uppercase tracking-widest text-fuchsia-700">
            Live commerce com avatares
          </p>
          <h1 className="mt-2 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Criadores licenciam o próprio avatar. Lojistas vendem no TikTok Shop e na Shopee.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-stone-600">
            Escolha um avatar, descreva o produto e receba o vídeo vertical pronto para postar. O
            criador aprova cada roteiro e recebe por cada vídeo, no Pix.
          </p>
        </div>
        <ol className="grid gap-2 text-sm">
          {[
            ["1", "Escolha o avatar", "Cada criador diz seus nichos, seu preço e o que não divulga."],
            ["2", "A IA escreve o roteiro", "No jeito do criador, sem promessas enganosas."],
            ["3", "Pague no Pix", "O criador fica com 80% de cada vídeo."],
            ["4", "O criador aprova, o vídeo sai", "Vertical 9:16, com legenda e selo de IA."],
          ].map(([n, t, d]) => (
            <li key={n} className="flex gap-3 rounded-2xl bg-white p-3 ring-1 ring-black/5">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#16131a] text-xs font-semibold text-white">
                {n}
              </span>
              <span>
                <b className="font-semibold">{t}.</b> <span className="text-stone-600">{d}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-stone-200/60" />}>
        <Showcase searchParams={searchParams} />
      </Suspense>

      <section className="grid gap-3 sm:grid-cols-3">
        {[
          ["Consentimento de verdade", "O criador aceita os termos, define o que não divulga e pode tirar o avatar da vitrine a qualquer hora."],
          ["Aprovação em cada vídeo", "Nenhum vídeo sai sem o criador ver e aprovar o roteiro. Se recusar, o pagamento volta."],
          ["Transparência para quem assiste", "Todo vídeo leva o selo de IA e #publi na legenda. Produtos proibidos são barrados na hora."],
        ].map(([t, d]) => (
          <div key={t} className="rounded-3xl bg-[#16131a] p-5 text-white">
            <p className="font-semibold">{t}</p>
            <p className="mt-1 text-sm text-white/70">{d}</p>
          </div>
        ))}
      </section>
    </main>
  );
}

async function Showcase({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const niche = typeof params.nicho === "string" ? params.nicho : undefined;
  const [list, empty] = await Promise.all([listCreators(niche), isEmpty()]);

  if (empty) {
    return (
      <div className="rounded-3xl bg-white p-8 text-center ring-1 ring-black/5">
        <p className="text-stone-600">A vitrine está vazia.</p>
        <form action={seedAction} className="mt-3">
          <button className="rounded-full bg-[#16131a] px-5 py-2.5 font-medium text-white">
            Carregar criadores de demonstração
          </button>
        </form>
      </div>
    );
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-xl font-semibold">Vitrine de avatares</h2>
        <nav className="flex flex-wrap gap-1 text-sm">
          <Link
            href="/"
            scroll={false}
            className={`rounded-full px-3 py-1 ring-1 ring-black/10 ${!niche ? "bg-[#16131a] text-white" : "bg-white"}`}
          >
            Todos
          </Link>
          {NICHES.map((n) => (
            <Link
              key={n}
              href={`/?nicho=${encodeURIComponent(n)}`}
              scroll={false}
              className={`rounded-full px-3 py-1 capitalize ring-1 ring-black/10 ${niche === n ? "bg-[#16131a] text-white" : "bg-white"}`}
            >
              {n}
            </Link>
          ))}
        </nav>
      </div>
      {list.length === 0 ? (
        <p className="rounded-3xl bg-white p-6 text-center text-stone-500 ring-1 ring-black/5">
          Nenhum avatar neste nicho ainda.
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((c) => (
            <li key={c.id}>
              <Link
                href={`/avatares/${c.id}`}
                className="group block overflow-hidden rounded-3xl bg-white ring-1 ring-black/5 transition hover:-translate-y-0.5 hover:shadow-lg"
              >
                <div className="relative aspect-[3/4] overflow-hidden bg-gradient-to-br from-fuchsia-100 to-orange-100">
                  {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa (HeyGen ou ilustração) */}
                  <img
                    src={c.imageUrl}
                    alt={`Avatar de ${c.name}`}
                    className="size-full object-cover transition group-hover:scale-[1.03]"
                  />
                  <AiBadge className="absolute left-2 top-2" />
                </div>
                <div className="p-3">
                  <p className="font-semibold">{c.name}</p>
                  <p className="text-sm text-stone-500">{c.handle}</p>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="text-xs capitalize text-stone-500">{c.niches.join(" · ")}</span>
                    <span className="text-sm font-semibold">{formatBRL(c.priceCents)}</span>
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
