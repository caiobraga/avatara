import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { canManageCreator } from "@/app/criador/access";
import { PresentationRecorder } from "@/components/recorder/PresentationRecorder";
import { Studio } from "@/components/studio/Studio";
import { Card } from "@/components/ui";
import { DEFAULT_LOOK } from "@/lib/looks";
import { anamConfigured } from "@/lib/anam";
import { getCreator, hasLiveVideo } from "@/lib/market";
import { listOutfits } from "@/lib/outfits";
import { firstName } from "@/lib/names";

export const metadata: Metadata = { title: "Estúdio", robots: { index: false } };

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
  const { id, modo } = await searchParams;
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
  const scriptMode = modo === "roteiro";
  const header = (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {back}
        <Link href="/conta#videos" className="text-sm text-brand-2 hover:underline">
          Meus vídeos →
        </Link>
      </div>
      <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">
        {scriptMode ? "Gravar com roteiro: " : "Estúdio de "}
        <span className="text-brand">{first}</span>
      </h1>
      <p className="mt-1 max-w-2xl text-stone-600">
        {scriptMode
          ? "O avatar lê o seu roteiro com uma voz padrão em português, por cima da sua tela."
          : "Mostre a sua tela e fale com a sua voz: o avatar fala junto, no canto do vídeo. Depois, corte e ajuste antes de baixar."}
      </p>
    </div>
  );

  if (!scriptMode) {
    const outfits = creator.demo ? [] : await listOutfits(creator.id);
    return (
      <div className="space-y-5">
        {header}
        <Studio
          creator={{
            id: creator.id,
            name: creator.name,
            imageUrl: creator.imageUrl,
            realtime: hasLiveVideo(creator),
            canCreateOutfits: !creator.demo && anamConfigured(),
          }}
          outfits={outfits.map((o) => ({ id: o.id, name: o.name, imageUrl: o.imageUrl }))}
          scriptModeHref={`/criador/gravar?id=${creator.id}&modo=roteiro`}
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {header}
      <p className="text-sm">
        <a href={`/criador/gravar?id=${creator.id}`} className="text-brand-2 underline">
          ← Voltar ao estúdio (gravar com a minha voz)
        </a>
      </p>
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
