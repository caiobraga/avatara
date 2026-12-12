import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { canManageCreator } from "@/app/criador/access";
import { formatDay } from "@/components/creator/orders";
import { DeleteRecording, EditRecording, RenameRecording } from "@/components/creator/RecordingDetails";
import { buttonClass, PageShell, Panel, SectionHeader } from "@/components/kit";
import { AvatarVoiceForm, ScreenAvatarComposer, type EngineChoice } from "@/components/creator/AvatarVoice";
import { Badge } from "@/components/kit";
import { falConfigured } from "@/lib/fal";
import { AVATAR_VOICE_MAX_SECONDS, freeMinutesLeft, getCreator, listOrders } from "@/lib/market";
import { isStoredMedia } from "@/lib/media";
import { ownVideoReady } from "@/lib/own-video";
import { providerMinuteCents } from "@/lib/providers";
import { getRecording } from "@/lib/recordings";
import { moneyFormatter } from "@/lib/region";

export const metadata: Metadata = { title: "Vídeo gravado", robots: { index: false } };

/**
 * A página de uma gravação do criador: o vídeo, o nome, baixar, o editor
 * (cortar, legenda, música, com "Salvar no site") e apagar. Só o navegador
 * que cuida do avatar vê; para os outros, a página não existe.
 */
export default function RecordingPage({ params }: PageProps<"/criador/videos/[id]">) {
  return (
    <PageShell>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-black/5" />}>
        <Recording params={params} />
      </Suspense>
    </PageShell>
  );
}

const fmt = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : null);
const mb = (b: number) =>
  b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;

async function Recording({ params }: { params: PageProps<"/criador/videos/[id]">["params"] }) {
  await connection();
  const rec = await getRecording((await params).id.slice(0, 40));
  const creator = rec ? await getCreator(rec.creatorId) : null;
  if (!rec || !creator || creator.demo || !(await canManageCreator(creator))) notFound();
  const src = `/api/recordings/${rec.id}/video`;
  const back = `/criador/videos?id=${encodeURIComponent(creator.id)}&de=gravados`;
  const [money, creatorOrders, freeLeft] = await Promise.all([
    moneyFormatter(),
    listOrders({ creatorId: creator.id }),
    freeMinutesLeft(creator.id),
  ]);
  const avatarOrders = creatorOrders.filter((o) => o.sourceRecordingId === rec.id);
  const layout = rec.layout ?? { kind: "upload" as const };
  const canAvatar = falConfigured() && ownVideoReady(creator) && isStoredMedia(creator.imageUrl);
  const engines: EngineChoice[] = canAvatar
    ? [
        {
          id: "kling",
          label: "Econômico (Kling)",
          description: "Boca em sincronia e gestos simples. Bom para a maioria dos vídeos.",
          price: money.brl(providerMinuteCents("kling")),
        },
        {
          id: "omnihuman",
          label: "Premium (OmniHuman)",
          description: "Expressões e movimentos mais naturais. Mais caro.",
          price: money.brl(providerMinuteCents("omnihuman")),
        },
      ]
    : [];
  const STATUS: Record<string, string> = {
    awaiting_payment: "Esperando o pagamento",
    awaiting_creator: "Pago, começando",
    generating: "Gerando",
    ready: "Pronto",
    failed: "Falhou",
    rejected: "Recusado",
    cancelled: "Cancelado",
  };

  return (
    <>
      <header className="grid gap-2">
        <Link href={back} className="text-sm font-semibold text-brand hover:underline">
          ← Vídeos de {creator.name}
        </Link>
        <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">{rec.title}</h1>
        <p className="text-sm text-muted">
          {["Gravado por você", fmt(rec.durationSeconds), mb(rec.sizeBytes), formatDay(rec.createdAt)].filter(Boolean).join(" · ")}
          {rec.edits > 0 && ` · editado ${rec.edits === 1 ? "1 vez" : `${rec.edits} vezes`}`}
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr] lg:items-start">
        <div className="grid gap-3">
          <video
            key={rec.videoKey}
            src={`${src}?k=${encodeURIComponent(rec.videoKey.slice(-12))}`}
            controls
            playsInline
            preload="metadata"
            className="max-h-[70vh] w-full rounded-3xl bg-black ring-1 ring-black/5"
          />
          <a href={`${src}?download=1`} className={buttonClass("primary", "sm")}>
            Baixar o vídeo
          </a>
        </div>
        <div className="grid gap-6">
          <Panel>
            <RenameRecording id={rec.id} title={rec.title} />
          </Panel>
          <Panel>
            <SectionHeader
              title="Com o meu avatar"
              description={`O seu avatar fala com a sua voz desta gravação (até ${AVATAR_VOICE_MAX_SECONDS} s).`}
            />
            {avatarOrders.length > 0 && (
              <ul className="mb-4 grid gap-3">
                {avatarOrders.map((o) => (
                  <li key={o.id} className="grid gap-2 rounded-2xl bg-black/[0.03] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Badge tone={o.status === "ready" ? "success" : o.status === "failed" ? "danger" : "neutral"}>
                        {STATUS[o.status] ?? o.status}
                      </Badge>
                      <Link href={`/pedidos/${o.id}`} className="text-sm font-semibold text-brand hover:underline">
                        {o.status === "awaiting_payment" ? "Pagar o pedido" : "Ver o pedido"}
                      </Link>
                    </div>
                    {o.status === "ready" && o.videoUrl && (
                      <>
                        <video src={o.videoUrl} controls playsInline className="max-h-72 w-full rounded-xl bg-black" />
                        {layout.kind === "screen" && (
                          <ScreenAvatarComposer
                            creatorId={creator.id}
                            recordingSrc={src}
                            avatarSrc={`/api/orders/${o.id}/video`}
                            box={layout.box}
                            title={rec.title}
                          />
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canAvatar ? (
              <AvatarVoiceForm
                recordingId={rec.id}
                creatorId={creator.id}
                videoSrc={src}
                seconds={rec.durationSeconds}
                engines={engines}
                screen={layout.kind === "screen"}
                freeLeft={freeLeft}
              />
            ) : (
              <p className="text-sm text-muted">
                Indisponível agora: precisa do vídeo de consentimento aceito, da licença ativa e do retrato do avatar pronto.
              </p>
            )}
          </Panel>
          <Panel>
            <SectionHeader
              title="Editar"
              description="Corte o começo e o fim, ponha legenda e música. Exporte, confira e salve no lugar deste vídeo, ou só baixe."
            />
            <EditRecording id={rec.id} />
          </Panel>
          <Panel>
            <DeleteRecording id={rec.id} />
          </Panel>
        </div>
      </div>
    </>
  );
}
