import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { idParam, loadCreatorArea } from "@/app/criador/data";
import { AreaSkeleton, backdropOf, CreatorHeader, ForeignCreator, NoCreator } from "@/components/creator/Area";
import { CoverForm } from "@/components/creator/CoverForm";
import { ProfileForm } from "@/components/CreatorForms";
import { PageShell, Panel, SectionHeader } from "@/components/kit";
import { NICHES } from "@/lib/personas";
import { availableProviders, creatorProviders, providerMinuteCents } from "@/lib/providers";

export const metadata: Metadata = { title: "Perfil do criador", robots: { index: false } };

/** O perfil público e a licença do avatar escolhido, com a prévia do cartão da vitrine. */
export default function CreatorProfilePage({ searchParams }: PageProps<"/criador/perfil">) {
  return (
    <PageShell>
      <Suspense fallback={<AreaSkeleton />}>
        <Profile searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const PATH = "/criador/perfil";

async function Profile({ searchParams }: { searchParams: PageProps<"/criador/perfil">["searchParams"] }) {
  await connection();
  const area = await loadCreatorArea(idParam((await searchParams).id));
  if (area.kind === "none") return <NoCreator />;
  if (area.kind === "foreign") return <ForeignCreator creator={area.creator} listed={area.listed} path={PATH} />;
  const { creator: c, listed } = area;
  // O preço da vitrine: o minuto do provedor mais barato que grava agora (sem nenhum pronto, o mais barato liberado).
  const ready = availableProviders(c);
  const minuteCents = Math.min(...(ready.length ? ready : creatorProviders(c)).map(providerMinuteCents));

  return (
    <>
      <CreatorHeader
        creator={c}
        listed={listed}
        path={PATH}
        eyebrow={c.name}
        title="Perfil"
        description="O que as lojas veem de você e as regras da sua licença."
      />
      {!c.demo && (
        <Panel>
          <SectionHeader title="Imagem de capa" description="A foto do topo da sua página pública." />
          <CoverForm creatorId={c.id} coverUrl={c.coverImageUrl} portraitUrl={c.imageUrl} />
        </Panel>
      )}
      {/* Só o que o formulário mostra: nada da foto do corpo nem do consentimento além do status. */}
      <ProfileForm
        key={c.id}
        creator={{
          id: c.id,
          name: c.name,
          handle: c.handle,
          bio: c.bio,
          niches: c.niches,
          voiceStyle: c.voiceStyle,
          greeting: c.greeting,
          gender: c.liveAvatar?.gender ?? "F",
          imageUrl: c.imageUrl,
          backdrop: backdropOf(c),
          blockedCategories: c.blockedCategories,
          autoApprove: c.autoApprove,
          licenseActive: c.licenseActive,
          licenseMinuteCents: c.licenseMinuteCents,
          consentStatus: c.consentStatus,
          demo: c.demo,
        }}
        niches={NICHES}
        minuteCents={minuteCents}
      />
    </>
  );
}
