import type { Metadata } from "next";
import { DeleteRecording } from "@/components/creator/RecordingDetails";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { idParam, loadCreatorArea } from "@/app/criador/data";
import { AreaSkeleton, CreatorHeader, ForeignCreator, NoCreator } from "@/components/creator/Area";
import { creatorHref, formatDay } from "@/components/creator/orders";
import { RecordingStudio } from "@/components/creator/RecordingStudio";
import { VideoEditButton } from "@/components/orders/VideoTools";
import { buttonClass, EmptyState, PageShell, Panel, SectionHeader, SubNav } from "@/components/kit";
import { AiBadge } from "@/components/ui";
import type { Recording } from "@/db/schema";
import { LiveAvatarRecorder, type LivePack } from "@/components/creator/LiveAvatarRecorder";
import { displayRemaining } from "@/lib/live";
import { freeMinutesLeft, hasLiveVideo, LIVE_RECORD_PACKS, listOrders, type OrderView } from "@/lib/market";
import { formatMinutes, quote } from "@/lib/pricing";
import { providerMinuteCents } from "@/lib/providers";
import { moneyFormatter } from "@/lib/region";
import { orderProvider } from "@/lib/order-edit";
import { PROVIDERS } from "@/lib/providers";
import { listRecordings } from "@/lib/recordings";

export const metadata: Metadata = { title: "Vídeos do avatar", robots: { index: false } };

/**
 * Os vídeos do criador, com filtro: as gravações dele (feitas no site, com a
 * voz dele e sem IA), os vídeos com IA que ele fez para si e os que as lojas
 * pediram com o avatar dele. No topo, "Gravar um vídeo". Cada gravação tem a
 * página de detalhes, com o editor; os vídeos com IA tocam, baixam e editam aqui.
 */
export default function CreatorVideosPage({ searchParams }: PageProps<"/criador/videos">) {
  return (
    <PageShell>
      <Suspense fallback={<AreaSkeleton />}>
        <Videos searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const PATH = "/criador/videos";

const FILTERS = [
  { id: "todos", label: "Todos", empty: "Nenhum vídeo ainda. Grave um aí em cima." },
  { id: "gravados", label: "Gravados por mim", empty: "Você ainda não gravou um vídeo aqui. Grave aí em cima." },
  { id: "meus", label: "Feitos com IA por mim", empty: "Você ainda não fez um vídeo com IA para você. Peça em Meu avatar." },
  { id: "lojas", label: "Feitos por lojas", empty: "Nenhuma loja fez um vídeo com o seu avatar ainda." },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const parseFilter = (v: string | string[] | undefined): Filter => {
  const s = Array.isArray(v) ? v[0] : v;
  return FILTERS.some((f) => f.id === s) ? (s as Filter) : "todos";
};

type Item =
  | { kind: "recording"; at: string; recording: Recording }
  | { kind: "order"; at: string; order: OrderView & { videoUrl: string } };

function matches(item: Item, f: Filter): boolean {
  if (f === "todos") return true;
  if (item.kind === "recording") return f === "gravados";
  return f === "meus" ? item.order.selfUse : f === "lojas" && !item.order.selfUse;
}

const duration = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : null);

async function Videos({ searchParams }: { searchParams: PageProps<"/criador/videos">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const area = await loadCreatorArea(idParam(params.id));
  if (area.kind === "none") return <NoCreator />;
  if (area.kind === "foreign") return <ForeignCreator creator={area.creator} listed={area.listed} path={PATH} />;
  const { creator, listed } = area;
  const filter = parseFilter(params.de);

  const [orders, recs, freeLeft, money] = await Promise.all([
    listOrders({ creatorId: creator.id }),
    creator.demo ? Promise.resolve([] as Recording[]) : listRecordings(creator.id),
    creator.demo ? Promise.resolve(0) : freeMinutesLeft(creator.id),
    moneyFormatter(),
  ]);
  // "Gravar ao vivo com o meu avatar": os minutos prontos e os pacotes (grátis do mês primeiro).
  const canLive = !creator.demo && creator.licenseActive && creator.consentStatus === "accepted" && hasLiveVideo(creator);
  const now = new Date();
  const liveCredits = orders
    .filter((o) => o.format === "live_record" && o.status === "ready")
    .map((o) => ({ orderId: o.id, seconds: displayRemaining(o, now) }))
    .filter((c) => c.seconds > 0);
  const livePacks: LivePack[] = LIVE_RECORD_PACKS.map((m) => {
    const q = quote({ minutes: m, licenseMinuteCents: 0, selfUse: true, minuteCents: providerMinuteCents("anam"), freeMinutesLeft: freeLeft });
    return { minutes: m, label: formatMinutes(m), price: money.brl(q.amountCents), free: q.amountCents === 0 };
  });
  const items: Item[] = [
    ...recs.map((r) => ({ kind: "recording" as const, at: r.createdAt, recording: r })),
    ...orders
      .filter((o): o is OrderView & { videoUrl: string } => o.kind === "video" && o.status === "ready" && Boolean(o.videoUrl))
      .map((o) => ({ kind: "order" as const, at: o.createdAt, order: o })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const shown = items.filter((i) => matches(i, filter));
  const current = FILTERS.find((f) => f.id === filter)!;

  return (
    <>
      <CreatorHeader
        creator={creator}
        listed={listed}
        path={PATH}
        eyebrow={creator.name}
        title="Vídeos"
        description="Grave os seus vídeos aqui e veja todos: os seus, os feitos com IA e os que as lojas pediram em seu nome."
      />

      {!creator.demo && (
        <Panel>
          <SectionHeader
            title="Gravar um vídeo"
            description="Com a câmera ou a tela e a câmera, com a sua voz. Grátis. Depois, edite na página do vídeo."
          />
          <RecordingStudio creatorId={creator.id} />
        </Panel>
      )}

      {!creator.demo && (
        <Panel>
          <SectionHeader
            id="ao-vivo"
            title="Gravar ao vivo com o meu avatar"
            description="Você fala e o seu avatar fala junto, com a sua voz, na hora. Sozinho ou no canto por cima da tela."
          />
          {canLive ? (
            <LiveAvatarRecorder creatorId={creator.id} credits={liveCredits} packs={livePacks} />
          ) : (
            <p className="text-sm text-muted">
              Indisponível agora: precisa do vídeo de consentimento aceito, da licença ativa e do rosto realista ao vivo.
            </p>
          )}
        </Panel>
      )}

      <SubNav
        current={creatorHref(PATH, creator.id, { de: filter })}
        items={FILTERS.map((f) => ({
          href: creatorHref(PATH, creator.id, { de: f.id }),
          label: `${f.label} (${items.filter((i) => matches(i, f.id)).length})`,
        }))}
      />

      {shown.length === 0 ? (
        <EmptyState title={current.label} description={current.empty} />
      ) : (
        <ul aria-label={current.label} className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item) =>
            item.kind === "recording" ? (
              <RecordingCard key={item.recording.id} rec={item.recording} />
            ) : (
              <OrderCard key={item.order.id} order={item.order} />
            ),
          )}
        </ul>
      )}
    </>
  );
}

function RecordingCard({ rec }: { rec: Recording }) {
  const src = `/api/recordings/${rec.id}/video`;
  return (
    <li className="grid content-start gap-3 rounded-3xl bg-white p-3 ring-1 ring-black/5">
      <Link href={`/criador/videos/${rec.id}`} className="block overflow-hidden rounded-2xl bg-black">
        <video src={`${src}#t=0.1`} muted playsInline preload="metadata" className="aspect-[9/16] w-full object-contain" />
      </Link>
      <div className="grid gap-0.5 px-1">
        <p className="truncate font-semibold text-ink">{rec.title}</p>
        <p className="text-xs text-muted">
          Gravado por você · {[duration(rec.durationSeconds), formatDay(rec.createdAt)].filter(Boolean).join(" · ")}
          {rec.edits > 0 && " · editado"}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <Link href={`/criador/videos/${rec.id}`} className={buttonClass("primary", "sm")}>
          Abrir e editar
        </Link>
        <a href={`${src}?download=1`} className={buttonClass("ghost", "sm")}>
          Baixar
        </a>
      </div>
      <div className="px-1">
        <DeleteRecording id={rec.id} label="Apagar" />
      </div>
    </li>
  );
}

function OrderCard({ order: o }: { order: OrderView & { videoUrl: string } }) {
  return (
    <li className="grid content-start gap-3 rounded-3xl bg-white p-3 ring-1 ring-black/5">
      <div className="relative overflow-hidden rounded-2xl bg-black">
        <video
          src={o.videoUrl}
          poster={o.thumbnailUrl ?? undefined}
          controls
          playsInline
          preload="metadata"
          className="aspect-[9/16] w-full object-contain"
        />
        <AiBadge className="absolute left-2 top-2" />
      </div>
      <div className="grid gap-0.5 px-1">
        <p className="truncate font-semibold text-ink">{o.productName}</p>
        <p className="text-xs text-muted">
          {o.selfUse ? "Feito com IA por você" : `Pedido por ${o.sellerName}`} · {PROVIDERS[orderProvider(o)].label} ·{" "}
          {formatDay(o.createdAt)}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 px-1">
        <a href={o.videoUrl} download className={buttonClass("primary", "sm")}>
          Baixar
        </a>
        <Link href={`/pedidos/${o.id}`} className={buttonClass("ghost", "sm")}>
          Ver o pedido
        </Link>
        <VideoEditButton orderId={o.id} captionText={o.script?.fala ?? ""} />
      </div>
    </li>
  );
}
