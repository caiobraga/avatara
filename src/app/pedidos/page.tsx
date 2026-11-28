import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { myOrderIds } from "@/app/actions";
import { StatusPill } from "@/components/ui";
import { listOrders } from "@/lib/market";
import { formatBRL } from "@/lib/money";

export default function OrdersPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight">Meus pedidos</h1>
      <Suspense fallback={<div className="h-64 animate-pulse rounded-3xl bg-stone-200/60" />}>
        <List />
      </Suspense>
    </main>
  );
}

async function List() {
  await connection();
  const ids = await myOrderIds();
  const list = await listOrders({ ids });
  if (list.length === 0) {
    return (
      <p className="rounded-3xl bg-white p-6 text-center text-stone-500 ring-1 ring-black/5">
        Nenhum pedido neste navegador. <Link href="/" className="text-fuchsia-700 underline">Escolha um avatar</Link>.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-black/5 rounded-3xl bg-white ring-1 ring-black/5">
      {list.map((o) => (
        <li key={o.id}>
          <Link href={`/pedidos/${o.id}`} className="flex items-center gap-3 p-4 hover:bg-stone-50">
            {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
            <img src={o.creator.imageUrl} alt="" className="size-11 rounded-xl object-cover" />
            <div className="mr-auto min-w-0">
              <p className="truncate font-medium">{o.productName}</p>
              <p className="text-sm text-stone-500">
                {o.creator.name} · {formatBRL(o.amountCents)}
              </p>
            </div>
            <StatusPill status={o.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
