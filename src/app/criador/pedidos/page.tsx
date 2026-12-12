import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { idParam, loadCreatorArea } from "@/app/criador/data";
import { AreaSkeleton, CreatorHeader, ForeignCreator, NoCreator } from "@/components/creator/Area";
import { CREATOR_TABS, countTabs, creatorHref, orderTab, parseTab } from "@/components/creator/orders";
import { ApprovalCard, OrderRow } from "@/components/creator/OrderCards";
import { EmptyState, PageShell, Panel, SubNav } from "@/components/kit";
import type { Product } from "@/db/schema";
import { listLiveProducts, listOrders } from "@/lib/market";
import { moneyFormatter } from "@/lib/region";

export const metadata: Metadata = { title: "Pedidos do criador", robots: { index: false } };

/** Os pedidos do avatar escolhido, por aba; "Para aprovar" tem o roteiro inteiro e os botões. */
export default function CreatorOrdersPage({ searchParams }: PageProps<"/criador/pedidos">) {
  return (
    <PageShell>
      <Suspense fallback={<AreaSkeleton />}>
        <Orders searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const PATH = "/criador/pedidos";

async function Orders({ searchParams }: { searchParams: PageProps<"/criador/pedidos">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const area = await loadCreatorArea(idParam(params.id));
  if (area.kind === "none") return <NoCreator />;
  if (area.kind === "foreign") return <ForeignCreator creator={area.creator} listed={area.listed} path={PATH} />;
  const { creator, listed } = area;
  const tab = parseTab(params.aba);

  const [orders, money] = await Promise.all([listOrders({ creatorId: creator.id }), moneyFormatter()]);
  const brl = money.brl;
  const counts = countTabs(orders);
  const shown = orders.filter((o) => orderTab(o) === tab);
  const current = CREATOR_TABS.find((t) => t.id === tab)!;
  // O criador aprova a live vendo os produtos dela; depois da aprovação, eles não mudam.
  const liveItems = new Map<string, Product[]>(
    tab === "aprovar"
      ? await Promise.all(
          shown.filter((o) => o.kind === "live").map(async (o) => [o.id, await listLiveProducts(o.id)] as const),
        )
      : [],
  );

  return (
    <>
      <CreatorHeader
        creator={creator}
        listed={listed}
        path={PATH}
        eyebrow={creator.name}
        title="Pedidos"
        description="Leia cada roteiro antes de aprovar. Ao recusar, diga o motivo: a loja vê."
      />

      <SubNav
        current={creatorHref(PATH, creator.id, { aba: tab })}
        items={CREATOR_TABS.map((t) => ({
          href: creatorHref(PATH, creator.id, { aba: t.id }),
          label: `${t.label} (${counts[t.id]})`,
        }))}
      />

      {shown.length === 0 ? (
        <EmptyState title={current.label} description={current.empty} />
      ) : tab === "aprovar" ? (
        <section aria-label="Pedidos para aprovar" className="grid gap-4">
          {shown.map((o) => (
            <ApprovalCard key={o.id} order={o} share={brl(o.creatorShareCents)} liveItems={liveItems.get(o.id)} />
          ))}
        </section>
      ) : (
        <Panel padding="sm">
          <ul aria-label={current.label} className="divide-y divide-black/5">
            {shown.map((o) => (
              <OrderRow key={o.id} order={o} amount={o.selfUse ? brl(o.amountCents) : brl(o.creatorShareCents)} />
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
