import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ButtonLink, hintClass, PageHeader, PageShell, Panel } from "@/components/kit";
import { LiveBroadcast } from "@/components/live/LiveBroadcast";
import { displayRemaining, LIVE_MIN_START_SECONDS, LIVE_TICK_SECONDS, liveBlockReason } from "@/lib/live";
import { canRunLive } from "@/lib/live-access";
import { DEFAULT_LOOK } from "@/lib/looks";
import { getOrder, liveShowcase } from "@/lib/market";
import { publicUrl } from "@/lib/media";
import { firstName } from "@/lib/names";
import { moneyFormatter } from "@/lib/region";

export const metadata: Metadata = { title: "Transmissão da live", robots: { index: false } };

/**
 * A transmissão de uma live paga: o palco para capturar no OBS
 * (ou no OBS) e o painel do operador. Abre com o cookie de quem comprou ou com
 * o link de transmissão (?k=...).
 */
export default function BroadcastPage({ params, searchParams }: PageProps<"/live/[id]">) {
  return (
    <PageShell>
      <Suspense fallback={<div className="mx-auto aspect-[9/16] w-full max-w-[420px] animate-pulse rounded-[28px] bg-black/5" />}>
        <Broadcast params={params} searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

async function Broadcast({
  params,
  searchParams,
}: {
  params: PageProps<"/live/[id]">["params"];
  searchParams: PageProps<"/live/[id]">["searchParams"];
}) {
  await connection();
  const { id } = await params;
  const k = (await searchParams).k;
  const key = typeof k === "string" ? k : null;
  const order = await getOrder(id);
  if (!order || order.kind !== "live" || !(await canRunLive(order, key))) notFound();

  const c = order.creator;
  const blocked = liveBlockReason(order);
  if (blocked) {
    return (
      <Panel padding="lg" className="mx-auto max-w-lg space-y-4 text-center">
        <p className="text-pretty leading-relaxed text-stone-700">{blocked}</p>
        <ButtonLink href={`/pedidos/${order.id}`} variant="primary">
          Ver o pedido
        </ButtonLink>
      </Panel>
    );
  }

  const [products, money] = await Promise.all([liveShowcase(order), moneyFormatter()]);
  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: `/pedidos/${order.id}`, label: "Pedido" }}
        eyebrow={`Transmissão · ${order.sellerName}`}
        title={
          <>
            Live com <span className="text-brand">{firstName(c.name)}</span>
          </>
        }
        actions={
          <p className={`max-w-sm ${hintClass}`}>
            No OBS, adicione uma captura de janela deste navegador e recorte só o palco. Use uma plataforma que aceite
            live com avatar de IA e marque a live como conteúdo gerado por IA.
          </p>
        }
      />
      <LiveBroadcast
        orderId={order.id}
        liveKey={key}
        creator={{
          id: c.id,
          name: c.name,
          handle: c.handle,
          imageUrl: c.imageUrl,
          backdrop: (c.liveAvatar?.look ?? DEFAULT_LOOK).backdrop,
          greeting: c.greeting ?? `Oi! Eu sou ${firstName(c.name)}, avatar de IA. Bora ver os produtos de hoje?`,
        }}
        products={products.map((p) => ({
          id: p.id,
          name: p.name,
          emoji: p.emoji,
          image: p.imageKey ? publicUrl(p.imageKey) : null,
          price: p.priceCents ? money.fmt(p.priceCents) : "Preço no anúncio",
        }))}
        initialRemaining={displayRemaining(order, new Date())}
        tickSeconds={LIVE_TICK_SECONDS}
        minStartSeconds={LIVE_MIN_START_SECONDS}
      />
    </div>
  );
}
