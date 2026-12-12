/**
 * Peças da área do criador (painel, pedidos, meu avatar e perfil), para
 * componentes de servidor: o topo com o retrato e a troca de avatar, os estados
 * sem avatar e o status da licença. O menu do topo já leva às páginas da área:
 * aqui não há uma segunda navegação.
 */
import type { ReactNode } from "react";
import { Badge, ButtonLink, EmptyState, PageHeader, Panel, type BadgeTone } from "@/components/kit";
import { Portrait } from "@/components/ui";
import type { Creator, CreatorConsent } from "@/db/schema";
import { DEFAULT_LOOK } from "@/lib/looks";
import { AvatarSwitcherMenu, type SwitcherItem } from "./AvatarSwitcher";
import { creatorHref } from "./orders";

export const backdropOf = (c: Pick<Creator, "liveAvatar">): [string, string] =>
  c.liveAvatar?.look?.backdrop ?? DEFAULT_LOOK.backdrop;

/**
 * Troca de avatar (quem tem mais de um, ou os de demonstração), na mesma página
 * com o outro `?id=`. Num avatar de outro navegador, ela aparece mesmo com um
 * só na lista, para a pessoa voltar aos seus.
 */
export function AvatarSwitcher({ listed, current, path }: { listed: Creator[]; current: Creator; path: string }) {
  const known = listed.some((c) => c.id === current.id);
  if (listed.length < (known ? 2 : 1)) return null;
  const items: SwitcherItem[] = listed.map((c) => ({
    id: c.id,
    name: c.name,
    handle: c.handle,
    imageUrl: c.imageUrl,
    backdrop: backdropOf(c),
    demo: c.demo,
    href: creatorHref(path, c.id),
  }));
  // Avatar de outro navegador: nem o retrato dele vai ao botão (o id não está na lista).
  return <AvatarSwitcherMenu items={items} currentId={current.id} />;
}

/** Topo de uma página da área: retrato, nome do avatar, título e a troca de avatar. */
export function CreatorHeader({
  creator,
  listed,
  path,
  eyebrow,
  title,
  description,
  actions,
}: {
  creator: Creator;
  listed: Creator[];
  /** A página atual (a troca de avatar fica nela). */
  path: string;
  eyebrow: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      {!creator.demo && !creator.accountId && (
        <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-amber-50 p-4 ring-1 ring-amber-200">
          <p className="text-sm text-amber-950">
            <strong>Proteja o seu avatar.</strong> Hoje ele está preso a este navegador: se limpar os dados ou trocar de
            aparelho, você perde o acesso. Crie a conta com e-mail e senha.
          </p>
          <ButtonLink href={`/entrar?modo=criar&next=${encodeURIComponent(path)}`} size="sm">
            Criar a conta
          </ButtonLink>
        </div>
      )}
    <PageHeader
      media={
        <Portrait
          src={creator.imageUrl}
          alt=""
          backdrop={backdropOf(creator)}
          loading="eager"
          className="size-16 shrink-0 rounded-[20px] ring-1 ring-black/5 sm:size-20 sm:rounded-3xl"
        />
      }
      eyebrow={
        <span className="inline-flex flex-wrap items-center gap-2">
          {eyebrow}
          {creator.demo && <Badge tone="neutral" className="normal-case tracking-normal">demonstração</Badge>}
        </span>
      }
      title={title}
      description={description}
      actions={
        <>
          {actions}
          <AvatarSwitcher listed={listed} current={creator} path={path} />
        </>
      }
    />
    </>
  );
}

/** Esqueleto enquanto a área carrega. */
export function AreaSkeleton() {
  return (
    <div aria-hidden className="space-y-8">
      <div className="flex items-center gap-4">
        <div className="size-20 animate-pulse rounded-3xl bg-black/5" />
        <div className="space-y-2">
          <div className="h-3 w-32 animate-pulse rounded-full bg-black/5" />
          <div className="h-8 w-56 animate-pulse rounded-full bg-black/5" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-[28px] bg-black/5" />
        ))}
      </div>
      <div className="h-80 animate-pulse rounded-[28px] bg-black/5" />
    </div>
  );
}

/** Ninguém para mostrar: nem avatar deste navegador nem de demonstração. */
export function NoCreator() {
  return (
    <EmptyState
      title="Você ainda não tem um avatar"
      description="Licencie o seu rosto e a sua voz: você define o preço por minuto e aprova cada roteiro."
      action={
        <ButtonLink href="/criador/novo" variant="brand">
          Licenciar meu avatar
        </ButtonLink>
      }
    />
  );
}

/** Avatar real de outro navegador: só o nome, nada de pedidos, ganhos nem retrato. */
export function ForeignCreator({ creator, listed, path }: { creator: Creator; listed: Creator[]; path: string }) {
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="text-brand text-xs font-semibold uppercase tracking-[0.18em]">Área do criador</p>
          <h1 className="text-3xl font-black tracking-tight text-ink sm:text-4xl">{creator.name}</h1>
        </div>
        <AvatarSwitcher listed={listed} current={creator} path={path} />
      </header>
      <Panel>
        <EmptyState
          title="Este avatar é de quem o cadastrou"
          description="Só o navegador em que o avatar foi cadastrado vê os pedidos, os ganhos e a licença dele."
          action={
            <ButtonLink href="/criador/novo" variant="secondary">
              Licenciar o meu avatar
            </ButtonLink>
          }
        />
      </Panel>
    </>
  );
}

/** Status da licença para o painel: rótulo, tom e o detalhe. */
export function licenseStatus(
  creator: Pick<Creator, "consentStatus" | "licenseActive" | "consentAt" | "consentVersion">,
  consent: Pick<CreatorConsent, "status" | "submittedAt" | "createdAt" | "revokedAt"> | null,
): { label: string; tone: BadgeTone; detail: string } {
  const day = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  if (creator.consentStatus === "pending") {
    return consent?.status === "review"
      ? { label: "Em conferência", tone: "info", detail: `Vídeo recebido em ${day(consent.submittedAt ?? consent.createdAt)}.` }
      : { label: "Falta o vídeo", tone: "warning", detail: "Grave o vídeo de consentimento." };
  }
  if (creator.consentStatus === "revoked") {
    return {
      label: "Revogada",
      tone: "danger",
      detail: consent?.revokedAt ? `Em ${day(consent.revokedAt)}; rosto apagado.` : "Rosto apagado.",
    };
  }
  return creator.licenseActive
    ? { label: "Ativa", tone: "success", detail: `Consentimento em vídeo em ${day(creator.consentAt)} (termos v${creator.consentVersion}).` }
    : { label: "Pausada", tone: "warning", detail: "O avatar está fora da vitrine. Ative no Perfil." };
}
