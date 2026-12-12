import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import { ButtonLink, PageHeader, PageShell } from "@/components/kit";
import { LiveRoom } from "@/components/live/LiveRoom";
import { DEFAULT_LOOK } from "@/lib/looks";
import { getCreator, hasLiveVideo, listProducts } from "@/lib/market";
import { firstName } from "@/lib/names";
import { quote } from "@/lib/pricing";
import { moneyFormatter } from "@/lib/region";
import { MARKETPLACE_LABEL } from "@/lib/script-schema";
import { SITE_NAME } from "@/lib/site";
import { withSentence } from "@/lib/structured-data";

/** Os metadados e a página leem o mesmo criador: uma consulta só por requisição. */
const loadCreator = cache(getCreator);

export async function generateMetadata({ params }: PageProps<"/ao-vivo/[id]">): Promise<Metadata> {
  const { id } = await params;
  const c = await loadCreator(id);
  // Sem criador, ou com a licença pausada ou revogada, a página é um 404: fora dos buscadores.
  if (!c?.licenseActive) return { title: "Sala ao vivo", robots: { index: false } };
  return {
    title: `Ao vivo com ${c.name}`,
    description: withSentence(
      c.bio,
      `Sala ao vivo no ${SITE_NAME}: converse em português, por texto ou voz, com o avatar de IA de ${c.name} e veja os produtos da sala.`,
    ),
    alternates: { canonical: `/ao-vivo/${encodeURIComponent(id)}` },
  };
}

export default function LivePage({ params }: PageProps<"/ao-vivo/[id]">) {
  return (
    <PageShell>
      <Suspense fallback={<div className="mx-auto aspect-[9/16] max-h-[70svh] w-full max-w-[440px] animate-pulse rounded-[32px] bg-black/5" />}>
        <Room params={params} />
      </Suspense>
    </PageShell>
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

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: "/#vitrine", label: "Vitrine" }}
        eyebrow="Sala ao vivo · avatar de IA"
        title={
          <>
            Ao vivo com <span className="text-brand">{first}</span>
          </>
        }
        actions={
          <ButtonLink href={`/avatares/${creator.id}`} variant="primary">
            Contratar {first}
            <span className="font-normal text-white/70 tabular-nums">
              {money.fmt(quote({ minutes: 1, licenseMinuteCents: creator.licenseMinuteCents, selfUse: false }).amountCents)}/min
            </span>
          </ButtonLink>
        }
      />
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
          realtime: hasLiveVideo(creator),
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
    </div>
  );
}
