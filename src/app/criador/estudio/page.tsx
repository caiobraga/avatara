import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { idParam, loadCreatorArea } from "@/app/criador/data";
import { AreaSkeleton, CreatorHeader, ForeignCreator, NoCreator } from "@/components/creator/Area";
import type { LivePack } from "@/components/creator/avatar-live";
import { creatorHref } from "@/components/creator/orders";
import { StudioRecorder } from "@/components/creator/StudioRecorder";
import { ButtonLink, EmptyState, PageShell, Panel, SectionHeader, SubNav } from "@/components/kit";
import { displayRemaining } from "@/lib/live";
import { freeMinutesLeft, hasLiveVideo, LIVE_RECORD_PACKS, listOrders } from "@/lib/market";
import { formatMinutes, quote } from "@/lib/pricing";
import { providerMinuteCents } from "@/lib/providers";
import { moneyFormatter } from "@/lib/region";

export const metadata: Metadata = { title: "Estúdio", robots: { index: false } };

/**
 * O Estúdio do criador: o lugar para gravar o avatar da Anam falando. Dois
 * modos, em abas, o avatar primeiro:
 * - "Avatar ao vivo" (o padrão, StudioRecorder com `avatar`): o criador fala no
 *   microfone e o avatar copia a boca e a voz dele, na hora, com as mesmas
 *   cenas e ajustes da câmera; gasta os minutos do pacote `live_record`.
 * - "Eu na câmera" (StudioRecorder): a câmera, a tela com a câmera no canto ou
 *   só a tela, com a voz dele, grátis e sem IA.
 * O que sai daqui vai para Vídeos; a página de cada gravação tem o editor e
 * "Com o meu avatar".
 */
export default function StudioPage({ searchParams }: PageProps<"/criador/estudio">) {
  return (
    <PageShell>
      <Suspense fallback={<AreaSkeleton />}>
        <Studio searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const PATH = "/criador/estudio";

const MODES = [
  { id: "avatar", label: "Avatar ao vivo" },
  { id: "camera", label: "Eu na câmera" },
] as const;
type Mode = (typeof MODES)[number]["id"];

/** Sem `modo` (ou um desconhecido, como o antigo `roteiro`), o Estúdio abre no avatar ao vivo. */
const parseMode = (v: string | string[] | undefined): Mode => ((Array.isArray(v) ? v[0] : v) === "camera" ? "camera" : "avatar");

async function Studio({ searchParams }: { searchParams: PageProps<"/criador/estudio">["searchParams"] }) {
  await connection();
  const params = await searchParams;
  const area = await loadCreatorArea(idParam(params.id));
  if (area.kind === "none") return <NoCreator />;
  if (area.kind === "foreign") return <ForeignCreator creator={area.creator} listed={area.listed} path={PATH} />;
  const { creator, listed } = area;
  const mode = parseMode(params.modo);
  const videos = creatorHref("/criador/videos", creator.id, { de: "gravados" });

  const header = (
    <CreatorHeader
      creator={creator}
      listed={listed}
      path={PATH}
      eyebrow={creator.name}
      title="Estúdio"
      description="Fale no microfone e o seu avatar fala junto, com a sua voz, na hora. Ou grave você na câmera. Depois, edite em Vídeos."
      actions={
        <ButtonLink href={videos} variant="secondary" size="sm">
          Meus vídeos
        </ButtonLink>
      }
    />
  );

  if (creator.demo) {
    return (
      <>
        {header}
        <EmptyState title="Estúdio fechado na demonstração" description="Licencie o seu avatar para gravar aqui." />
      </>
    );
  }

  return (
    <>
      {header}
      <SubNav
        current={creatorHref(PATH, creator.id, { modo: mode })}
        items={MODES.map((m) => ({ href: creatorHref(PATH, creator.id, { modo: m.id }), label: m.label }))}
      />
      {mode === "camera" ? (
        <StudioRecorder creatorId={creator.id} />
      ) : (
        <LiveAvatar creatorId={creator.id} ready={creator.licenseActive && creator.consentStatus === "accepted" && hasLiveVideo(creator)} />
      )}
      <p className="text-center text-xs text-muted">
        As gravações ficam em{" "}
        <Link href={videos} className="font-semibold text-brand-2 hover:underline">
          Vídeos
        </Link>
        , só com você, até você publicar ou baixar.
      </p>
    </>
  );
}

/** Os minutos prontos e os pacotes (os grátis do mês primeiro) do avatar ao vivo. */
async function LiveAvatar({ creatorId, ready }: { creatorId: string; ready: boolean }) {
  if (!ready) {
    return (
      <Panel>
        <SectionHeader id="ao-vivo" title="Avatar ao vivo" description="Você fala e o seu avatar copia, ao mesmo tempo, a boca e a voz." />
        <p className="text-sm text-muted">
          Indisponível agora: precisa do vídeo de consentimento aceito, da licença ativa e do rosto realista ao vivo.
          Enquanto isso, grave em &quot;Eu na câmera&quot;.
        </p>
      </Panel>
    );
  }
  const [orders, freeLeft, money] = await Promise.all([listOrders({ creatorId }), freeMinutesLeft(creatorId), moneyFormatter()]);
  const now = new Date();
  const credits = orders
    .filter((o) => o.format === "live_record" && o.status === "ready")
    .map((o) => ({ orderId: o.id, seconds: displayRemaining(o, now) }))
    .filter((c) => c.seconds > 0);
  const packs: LivePack[] = LIVE_RECORD_PACKS.map((m) => {
    const q = quote({ minutes: m, licenseMinuteCents: 0, selfUse: true, minuteCents: providerMinuteCents("anam"), freeMinutesLeft: freeLeft });
    return { minutes: m, label: formatMinutes(m), price: money.brl(q.amountCents), free: q.amountCents === 0 };
  });
  return <StudioRecorder creatorId={creatorId} avatar={{ credits, packs }} />;
}
