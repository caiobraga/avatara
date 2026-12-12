import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { LiveRoom } from "@/components/live/LiveRoom";
import { DEFAULT_LOOK } from "@/lib/looks";
import { getCreator, hasLiveVideo, listProducts } from "@/lib/market";
import { firstName } from "@/lib/names";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";
import { asSentence, creatorMetadata } from "@/lib/site";

/** Os metadados e a página leem o mesmo criador: uma consulta só por requisição. */
const loadCreator = cache(getCreator);

export async function generateMetadata({ params }: PageProps<"/ao-vivo/[id]">): Promise<Metadata> {
  const c = await loadCreator((await params).id);
  return c?.licenseActive
    ? creatorMetadata(c, `/ao-vivo/${c.id}`, `Ao vivo com ${c.name}`)
    : { title: "Sala ao vivo", robots: { index: false } };
}

export default function LivePage({ params }: PageProps<"/ao-vivo/[id]">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-10">
      <Suspense fallback={<div className="mx-auto aspect-[9/16] max-w-[440px] animate-pulse rounded-[32px] bg-stone-200/60" />}>
        <Room params={params} />
      </Suspense>
    </main>
  );
}

async function Room({ params }: { params: PageProps<"/ao-vivo/[id]">["params"] }) {
  await connection();
  const { id } = await params;
  const creator = await loadCreator(id);
  if (!creator || !creator.licenseActive) notFound();
  const [products, money] = await Promise.all([listProducts(creator.id), moneyFormatter()]);
  const live = creator.liveAvatar;
  const first = firstName(creator.name);
  const realtime = hasLiveVideo(creator);
  const showcase =
    products.length === 0 ? "" : products.length === 1 ? ", e mostra o produto da sala" : `, e mostra os ${products.length} produtos da sala`;
  const about = [
    `${creator.name} (${creator.handle}) é um avatar de IA${creator.demo ? " de uma persona de demonstração" : ""}.`,
    asSentence(creator.bio),
    `Na sala, você conversa com ${first} em português, por texto ou, se o navegador permitir, pelo microfone. ${first} responde ${
      realtime ? "com rosto e voz em tempo real" : "com a voz do aparelho e legenda"
    }${showcase}.`,
    "Todo o conteúdo é gerado por IA e identificado como publicidade (#publi).",
  ]
    .filter(Boolean)
    .join(" ");

  // A descrição da sala sai no HTML do servidor: quem não clica em "Entrar na sala" (buscadores,
  // leitores de tela, IAs) sabe quem é o avatar, como conversar e o que está à venda.
  return (
    <article className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-2xl">
          <Link href="/" className="text-sm text-muted hover:text-foreground">
            ← Vitrine
          </Link>
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
            Ao vivo com <span className="text-brand">{first}</span>
          </h1>
          <p className="mt-2 text-sm text-muted">{about}</p>
        </div>
        <Link
          href={`/avatares/${creator.id}`}
          className="rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white"
        >
          Contratar {first} · {money.fmt(creator.priceCents)}/vídeo
        </Link>
      </div>
      <LiveRoom
        creator={{
          id: creator.id,
          name: creator.name,
          handle: creator.handle,
          imageUrl: creator.imageUrl,
          greeting:
            creator.greeting ??
            `Oi! Eu sou ${first}, avatar de IA aqui no Avatara. Me pergunta sobre os produtos da sala!`,
          idleVideoUrl: creator.previewVideoUrl,
          gender: live?.gender ?? "F",
          backdrop: (live?.look ?? DEFAULT_LOOK).backdrop,
          pitch: live?.pitch ?? 1,
          rate: live?.rate ?? 1,
          realtime,
        }}
        products={products.map((p) => ({
          id: p.id,
          name: p.name,
          price: p.priceCents ? money.fmt(p.priceCents) : "Preço no anúncio",
          marketplace: MARKETPLACE_LABEL[p.marketplace],
          emoji: p.emoji,
          url: p.url,
        }))}
      />
    </article>
  );
}
