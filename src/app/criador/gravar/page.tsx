import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { canManageCreator } from "@/app/criador/access";
import { PresentationRecorder } from "@/components/recorder/PresentationRecorder";
import { Card } from "@/components/ui";
import { DEFAULT_LOOK } from "@/lib/looks";
import { getCreator, hasLiveVideo } from "@/lib/market";
import { firstName } from "@/lib/names";

export const metadata: Metadata = { title: "Gravar apresentação", robots: { index: false } };

/**
 * O criador grava uma apresentação com o próprio avatar: a tela dele com o
 * avatar por cima, falando o roteiro. Só o dono do avatar (o navegador que o
 * cadastrou, ou qualquer um nos de demonstração), com a licença ativa.
 */
export default function RecordPage({ searchParams }: PageProps<"/criador/gravar">) {
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense fallback={<div className="h-[600px] animate-pulse rounded-3xl bg-stone-200/60" />}>
        <Recorder searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Recorder({ searchParams }: { searchParams: PageProps<"/criador/gravar">["searchParams"] }) {
  await connection();
  const { id } = await searchParams;
  const creator = typeof id === "string" ? await getCreator(id) : null;
  const back = (
    <Link href={creator ? `/criador?id=${creator.id}` : "/criador"} className="text-sm text-muted hover:text-foreground">
      ← Painel do criador
    </Link>
  );

  const allowed = creator && (await canManageCreator(creator));
  if (!creator || !allowed) {
    return (
      <div className="space-y-4">
        {back}
        <Card>
          <p className="text-stone-600">Só quem cadastrou o avatar grava apresentações com ele.</p>
        </Card>
      </div>
    );
  }
  if (creator.consentStatus !== "accepted" || !creator.licenseActive) {
    return (
      <div className="space-y-4">
        {back}
        <Card>
          <p className="text-stone-600">
            {creator.consentStatus === "accepted"
              ? "A licença do avatar está pausada. Reative no painel para gravar."
              : "O avatar ainda não pode ser usado: falta o vídeo de consentimento aprovado."}
          </p>
        </Card>
      </div>
    );
  }

  const live = creator.liveAvatar;
  const first = firstName(creator.name);
  return (
    <div className="space-y-5">
      <div>
        {back}
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
          Gravar apresentação com <span className="text-brand">{first}</span>
        </h1>
        <p className="mt-1 max-w-2xl text-stone-600">
          Mostre a sua tela enquanto o seu avatar apresenta: ele aparece no canto, fala o seu roteiro e tudo sai num
          único vídeo.
        </p>
      </div>
      <PresentationRecorder
        firstName={first}
        creator={{
          id: creator.id,
          name: creator.name,
          imageUrl: creator.imageUrl,
          idleVideoUrl: creator.previewVideoUrl,
          gender: live?.gender ?? "F",
          backdrop: (live?.look ?? DEFAULT_LOOK).backdrop,
          pitch: live?.pitch ?? 1,
          rate: live?.rate ?? 1,
          realtime: hasLiveVideo(creator),
        }}
      />
    </div>
  );
}
