import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { canManageCreator } from "@/app/criador/access";
import { Card, StatusPill } from "@/components/ui";
import { VideoLibrary } from "@/components/VideoLibrary";
import type { Creator } from "@/db/schema";
import { listAllCreators, listOrders } from "@/lib/market";
import { firstName } from "@/lib/names";
import { moneyFormatter } from "@/lib/region";
import { listMyVideos } from "@/lib/videos";
import { myOrderIds } from "@/lib/visitor";

export const metadata: Metadata = { title: "Minha área", robots: { index: false } };

/**
 * Área de quem usa o site, sem login: os avatares que este navegador cadastrou
 * (com o estúdio e o painel), os vídeos guardados do estúdio e os pedidos feitos
 * aqui. Tudo vem dos cookies assinados de criador/access.ts, lib/videos.ts e
 * lib/visitor.ts.
 */
export default function AccountPage() {
  return (
    <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Minha área</h1>
        <p className="mt-1 text-sm text-stone-500">
          Sem login: o que aparece aqui fica guardado neste navegador. Use sempre o mesmo navegador.
        </p>
      </div>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-stone-200/60" />}>
        <Account />
      </Suspense>
    </main>
  );
}

type License = { label: string; tone: string; canRecord: boolean };

function license(c: Creator): License {
  if (c.consentStatus === "pending") return { label: "Falta o vídeo de consentimento", tone: "text-amber-700", canRecord: false };
  if (c.consentStatus === "revoked") return { label: "Licença revogada", tone: "text-red-700", canRecord: false };
  if (!c.licenseActive) return { label: "Licença pausada", tone: "text-red-700", canRecord: false };
  return { label: "Licença ativa", tone: "text-emerald-700", canRecord: true };
}

async function Account() {
  await connection();
  const all = await listAllCreators();
  const manageable = await Promise.all(all.map((c) => (c.demo ? false : canManageCreator(c))));
  const mine = all.filter((_, i) => manageable[i]);
  const demos = all.filter((c) => c.demo && c.consentStatus === "accepted" && c.licenseActive).slice(0, 4);
  const ids = await myOrderIds();
  const [orders, money, videos] = await Promise.all([ids.length ? listOrders({ ids }) : [], moneyFormatter(), listMyVideos()]);

  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Meus avatares</h2>
          <Link href="/criador/novo" className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-black">
            Criar meu avatar
          </Link>
        </div>

        {mine.length === 0 ? (
          <div className="space-y-2 rounded-2xl bg-stone-50 p-4 text-sm text-stone-600">
            <p>Você ainda não criou um avatar neste navegador.</p>
            <ol className="list-decimal space-y-1 pl-5">
              <li>Toque em “Criar meu avatar” e preencha o cadastro.</li>
              <li>Grave o vídeo de consentimento (de 20 a 75 s; dá para gravar no celular pelo QR code).</li>
              <li>Com a licença ativa, volte aqui e toque em “Abrir o estúdio”.</li>
            </ol>
          </div>
        ) : (
          <ul className="space-y-3">
            {mine.map((c) => {
              const l = license(c);
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-stone-50 p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                  <img src={c.imageUrl} alt="" className="size-12 rounded-xl object-cover ring-1 ring-black/5" />
                  <div className="mr-auto min-w-0">
                    <p className="truncate font-medium">{c.name}</p>
                    <p className={`text-sm ${l.tone}`}>{l.label}</p>
                  </div>
                  {l.canRecord && (
                    <Link
                      href={`/criador/gravar?id=${c.id}`}
                      className="rounded-full bg-brand-2 px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
                    >
                      Abrir o estúdio
                    </Link>
                  )}
                  <Link href={`/criador?id=${c.id}`} className="rounded-full bg-white px-4 py-2 text-sm ring-1 ring-black/10 hover:bg-stone-100">
                    {c.consentStatus === "pending" ? "Gravar o consentimento" : "Painel"}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {demos.length > 0 && (
        <Card className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Testar o estúdio com um avatar de demonstração</h2>
            <p className="text-sm text-stone-600">
              Mostre a sua tela e fale com a sua voz: um avatar de demonstração fala junto, no canto. Depois, corte, troque o
              fundo e baixe o vídeo. Funciona no computador, no Chrome ou no Edge.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {demos.map((c) => (
              <Link
                key={c.id}
                href={`/criador/gravar?id=${c.id}`}
                className="flex items-center gap-2 rounded-full bg-white py-1 pl-1 pr-3 text-sm ring-1 ring-black/10 hover:bg-stone-50"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                <img src={c.imageUrl} alt="" className="size-7 rounded-full object-cover" />
                {firstName(c.name)}
              </Link>
            ))}
          </div>
        </Card>
      )}

      <Card className="space-y-3">
        <h2 id="videos" className="scroll-mt-24 text-lg font-semibold">
          Meus vídeos
        </h2>
        <VideoLibrary
          initial={videos.map((v) => ({
            id: v.id,
            title: v.title,
            creatorName: v.creatorName,
            createdAt: v.createdAt,
            durationMs: v.durationMs,
            sizeBytes: v.sizeBytes,
            hasThumb: Boolean(v.thumbKey),
          }))}
        />
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Meus pedidos</h2>
          {orders.length > 5 && (
            <Link href="/pedidos" className="text-sm text-brand-2 underline">
              Ver todos ({orders.length})
            </Link>
          )}
        </div>
        {orders.length === 0 ? (
          <p className="text-sm text-stone-500">
            Nenhum pedido neste navegador. <Link href="/#vitrine" className="text-brand-2 underline">Escolha um avatar</Link>.
          </p>
        ) : (
          <ul className="divide-y divide-black/5">
            {orders.slice(0, 5).map((o) => (
              <li key={o.id}>
                <Link href={`/pedidos/${o.id}`} className="flex items-center gap-3 py-3 hover:bg-stone-50">
                  {/* eslint-disable-next-line @next/next/no-img-element -- imagem de avatar externa */}
                  <img src={o.creator.imageUrl} alt="" className="size-10 rounded-xl object-cover" />
                  <div className="mr-auto min-w-0">
                    <p className="truncate font-medium">{o.productName}</p>
                    <p className="text-sm text-stone-500">
                      {o.creator.name} · {money.fmt(o.amountCents)}
                    </p>
                  </div>
                  <StatusPill status={o.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
