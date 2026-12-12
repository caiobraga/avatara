import type { Metadata } from "next";
import { VideoPhotoPanel } from "@/components/creator/VideoPhotoPanel";
import { publicUrl } from "@/lib/media";
import { connection } from "next/server";
import { Suspense } from "react";
import { idParam, loadCreatorArea } from "@/app/criador/data";
import { AreaSkeleton, backdropOf, CreatorHeader, ForeignCreator, licenseStatus, NoCreator } from "@/components/creator/Area";
import { LookPanel } from "@/components/creator/LookPanel";
import { SelfUsePanel } from "@/components/creator/SelfUse";
import { VoicePanel } from "@/components/creator/VoicePanel";
import { ConsentControls, ProvidersForm } from "@/components/CreatorForms";
import { Badge, ButtonLink, hintClass, Notice, PageShell, Panel, SectionHeader } from "@/components/kit";
import { AiBadge, Portrait } from "@/components/ui";
import { SELLER_PROVIDERS } from "@/db/schema";
import { latestConsent } from "@/lib/consent";
import { LOOK_BACKGROUNDS, LOOK_OUTFITS, lookAvailable, syncLook } from "@/lib/look";
import { freeMinutesLeft, getCreator, hasLiveVideo } from "@/lib/market";
import { creatorProviders, providerChoice, providerMinuteCents, providerMissing } from "@/lib/providers";
import { moneyFormatter } from "@/lib/region";
import { hasLiveClone } from "@/lib/voice";

export const metadata: Metadata = { title: "Meu avatar", robots: { index: false } };

/** O avatar em si: rosto e consentimento, como ele grava, usar o próprio avatar e a página pública. */
export default function CreatorAvatarPage({ searchParams }: PageProps<"/criador/avatar">) {
  return (
    <PageShell>
      <Suspense fallback={<AreaSkeleton />}>
        <Avatar searchParams={searchParams} />
      </Suspense>
    </PageShell>
  );
}

const PATH = "/criador/avatar";

async function Avatar({ searchParams }: { searchParams: PageProps<"/criador/avatar">["searchParams"] }) {
  await connection();
  const area = await loadCreatorArea(idParam((await searchParams).id));
  if (area.kind === "none") return <NoCreator />;
  if (area.kind === "foreign") return <ForeignCreator creator={area.creator} listed={area.listed} path={PATH} />;
  const { listed } = area;
  let { creator } = area;
  // Uma prévia de visual na fila da fal: confere agora (a página se atualiza enquanto espera).
  let lookNotice: string | null = null;
  if (creator.lookJobId) {
    lookNotice = await syncLook(creator).catch((err) => {
      console.error(JSON.stringify({ event: "look.sync_failed", creatorId: creator.id, error: String(err) }));
      return null;
    });
    creator = (await getCreator(creator.id)) ?? creator;
  }

  const [money, consent] = await Promise.all([moneyFormatter(), latestConsent(creator.id)]);
  const license = licenseStatus(creator, consent);
  // "Como o seu avatar grava": todos os provedores, com o minuto de plataforma e o que falta.
  const enabled = creatorProviders(creator);
  const providers = SELLER_PROVIDERS.map((p) => ({
    ...providerChoice(p, money.brl(providerMinuteCents(p))),
    enabled: enabled.includes(p),
    rank: enabled.indexOf(p),
    missing: providerMissing(creator, p),
  }));
  // A chave da foto do corpo não vai ao navegador: só se ela existe.
  const hasBodyPhoto = Boolean(creator.bodyPhotoKey);
  const realFace = hasLiveVideo(creator);

  return (
    <>
      <CreatorHeader
        creator={creator}
        listed={listed}
        path={PATH}
        eyebrow={creator.name}
        title="Meu avatar"
        description="O seu rosto, como ele grava os vídeos e como usar o avatar para os seus produtos."
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8">
        <div className="grid min-w-0 content-start gap-6">
          <Panel>
            <SectionHeader
              title="Rosto e consentimento"
              description="O vídeo de consentimento prova que é você e dá o rosto e a voz do avatar."
              action={<Badge tone={license.tone}>Licença {license.label.toLowerCase()}</Badge>}
            />
            {creator.demo ? (
              <Notice tone="info">Avatar de demonstração: o rosto vem de um avatar licenciado da Anam e não muda.</Notice>
            ) : (
              <ConsentControls
                creatorId={creator.id}
                consentStatus={creator.consentStatus}
                licenseActive={creator.licenseActive}
                hasBodyPhoto={hasBodyPhoto}
                inReview={consent?.status === "review"}
              />
            )}
          </Panel>

          {!creator.demo && creator.consentStatus === "accepted" && (
            <Panel>
              <SectionHeader
                title="Sua voz"
                description="O avatar fala com a sua voz de verdade: clone a partir de uns 30 segundos de você falando."
              />
              <VoicePanel
                creatorId={creator.id}
                liveClone={hasLiveClone(creator)}
                videoClone={Boolean(creator.falVoiceId)}
                previewUrl={creator.voicePreviewUrl}
                hasConsentVideo={consent?.status === "accepted" && Boolean(consent.videoKey)}
              />
            </Panel>
          )}

          {!creator.demo && creator.consentStatus === "accepted" && (
            <Panel>
              <SectionHeader
                title="Foto para os vídeos"
                description="Uma foto nítida do seu rosto deixa os vídeos com IA muito mais parecidos com você."
              />
              <VideoPhotoPanel
                creatorId={creator.id}
                photoUrl={creator.videoPhotoKey ? publicUrl(creator.videoPhotoKey) : null}
              />
            </Panel>
          )}

          <Panel>
            <SectionHeader
              title="Visual do avatar"
              description="Troque o fundo e a roupa do seu avatar. Você vê a prévia antes de usar."
            />
            <LookPanel
              creatorId={creator.id}
              currentUrl={creator.imageUrl}
              previewUrl={creator.lookPreviewUrl}
              pending={Boolean(creator.lookJobId)}
              blocked={lookAvailable(creator)}
              notice={lookNotice}
              backgrounds={Object.entries(LOOK_BACKGROUNDS).map(([id, b]) => ({ id, label: b.label }))}
              outfits={Object.entries(LOOK_OUTFITS).map(([id, o]) => ({ id, label: o.label }))}
            />
          </Panel>

          <Panel>
            <SectionHeader
              title="Como o seu avatar grava"
              description="Marque os formatos que as lojas podem pedir. O padrão já vem escolhido no pedido."
            />
            <ProvidersForm key={creator.id} creatorId={creator.id} providers={providers} readOnly={creator.demo} />
          </Panel>

          <SelfUsePanel creator={creator} money={money} freeLeft={creator.demo ? 0 : await freeMinutesLeft(creator.id)} />
        </div>

        <aside className="grid content-start gap-6">
          <Panel>
            <SectionHeader title="Página pública" />
            <div className="relative overflow-hidden rounded-3xl ring-1 ring-black/5">
              <Portrait src={creator.imageUrl} alt={`Avatar de ${creator.name}`} backdrop={backdropOf(creator)} className="aspect-[3/4]" />
              <AiBadge className="absolute bottom-2 left-2" />
            </div>
            {creator.licenseActive ? (
              <div className="mt-4 grid gap-2">
                <ButtonLink href={`/avatares/${creator.id}`} variant="brand" className="w-full">
                  Abrir a página pública
                </ButtonLink>
                <p className={hintClass}>É aqui que as lojas contratam vídeos e lives com o seu avatar.</p>
              </div>
            ) : (
              <p className={`mt-4 ${hintClass}`}>A página pública aparece quando a licença estiver ativa.</p>
            )}
          </Panel>
          <Panel padding="sm">
            <ul className="grid gap-3 text-sm">
              <Check ok={creator.consentStatus === "accepted"} label="Consentimento em vídeo" />
              <Check ok={realFace} label="Rosto realista" />
              <Check ok={hasBodyPhoto} label="Foto do corpo" />
            </ul>
          </Panel>
        </aside>
      </div>
    </>
  );
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex items-center justify-between gap-3">
      <span className="font-medium text-ink">{label}</span>
      <Badge tone={ok ? "success" : "neutral"}>{ok ? "Pronto" : "Falta"}</Badge>
    </li>
  );
}
