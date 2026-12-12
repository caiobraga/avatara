/**
 * Provedores do avatar: quem grava o vídeo (e a live). O criador escolhe quais
 * libera para o avatar dele (`creators.avatar_providers`), e a empresa escolhe
 * um deles no pedido (`orders.provider`). Cada provedor tem o seu minuto de
 * plataforma, perto do nosso custo, e o seu formato de vídeo:
 * - anam: rosto e ombros, ao vivo e em vídeo (o padrão, o mais barato);
 * - omnihuman: corpo inteiro com o produto na mão (fal, ByteDance OmniHuman 1.5);
 * - kling: o mesmo corpo inteiro com o produto, mais barato e mais simples (fal, Kling AI Avatar);
 * - sync: o vídeo que o próprio criador gravou, com a fala nova na voz dele (fal,
 *   Sync Labs lipsync-2). Só no uso próprio: loja nenhuma pede, e o criador não libera.
 * Só cálculo e leitura do ambiente, sem banco: calcule no servidor e mande o
 * resultado pronto para o navegador (ProviderChoice). O navegador importa daqui
 * só tipos: este módulo puxa a fal e a Anam.
 */

import type { AvatarProvider, Creator, VideoFormat } from "@/db/schema";
import { AVATAR_PROVIDERS, SELLER_PROVIDERS } from "@/db/schema";
import { anamConfigured } from "./anam";
import { intEnv } from "./env";
import { falConfigured } from "./fal";
import { creatorVoice, fullBodyReady } from "./full-body";
import { ownVideoReady } from "./own-video";
import { platformMinuteCents } from "./pricing";

export interface ProviderInfo {
  id: AvatarProvider;
  /** Nome curto na tela. */
  label: string;
  /** Uma frase para a empresa e o criador escolherem. */
  description: string;
  /** "head" grava pela Anam; "full_body" monta a cena com o produto e anima pela fal. */
  format: VideoFormat;
  /** Faz live? Só a Anam faz avatar em tempo real. */
  live: boolean;
  /** Variável do minuto de plataforma e o padrão, em centavos. */
  minuteEnv: string;
  minuteDefault: number;
}

export const PROVIDERS: Record<AvatarProvider, ProviderInfo> = {
  anam: {
    id: "anam",
    label: "Rosto e ombros",
    description: "O avatar fala para a câmera. Grava vídeo e faz live.",
    format: "head",
    live: true,
    minuteEnv: "PLATFORM_MINUTE_CENTS",
    minuteDefault: 99,
  },
  omnihuman: {
    id: "omnihuman",
    label: "Corpo inteiro, premium",
    description: "Do quadril para cima, com o produto na mão, mãos e gestos naturais. Só vídeo.",
    format: "full_body",
    live: false,
    minuteEnv: "FULL_BODY_MINUTE_CENTS",
    // OmniHuman 1.5 na fal: US$ 0,16 por segundo (~R$ 53 o minuto), mais a cena e a voz.
    // Subsidiado (12/12/2026): R$ 15,00, abaixo do custo, para a empresa experimentar.
    minuteDefault: 1500,
  },
  kling: {
    id: "kling",
    label: "Corpo inteiro, econômico",
    description: "Com o produto na mão, gestos mais simples. Só vídeo.",
    format: "full_body",
    live: false,
    minuteEnv: "KLING_MINUTE_CENTS",
    // Kling AI Avatar v2 Pro na fal: US$ 0,115 por segundo (US$ 6,90 o minuto,
    // ~R$ 38 a R$ 5,50), mais a cena (US$ 0,15) e a voz (~US$ 0,10): ~R$ 39,50.
    // Subsidiado (12/12/2026): R$ 5,00, abaixo do custo, para a empresa experimentar.
    minuteDefault: 500,
  },
  sync: {
    id: "sync",
    label: "Seu vídeo, fala nova",
    description: "O vídeo que você gravou, com a boca sincronizada à fala nova na sua voz. Só para você.",
    format: "own_video",
    live: false,
    minuteEnv: "OWN_VIDEO_MINUTE_CENTS",
    // Sync Labs lipsync-2 na fal: US$ 3 o minuto (~R$ 17,30), mais o clone da voz
    // (US$ 1,50 por pedido) e a fala (~US$ 0,10). Ajuste com OWN_VIDEO_MINUTE_CENTS.
    minuteDefault: 2990,
  },
};

const isSellerProvider = (v: unknown): v is AvatarProvider =>
  typeof v === "string" && (SELLER_PROVIDERS as readonly string[]).includes(v);

export const isProvider = (v: unknown): v is AvatarProvider =>
  typeof v === "string" && (AVATAR_PROVIDERS as readonly string[]).includes(v);

/**
 * Minuto de plataforma do provedor, em centavos (do ambiente, com teto de R$ 1.000).
 * O da Anam é o de sempre (lib/pricing.ts): o mesmo da live.
 */
export function providerMinuteCents(p: AvatarProvider): number {
  if (p === "anam") return platformMinuteCents();
  const info = PROVIDERS[p];
  const n = intEnv(info.minuteEnv, info.minuteDefault);
  return n > 0 && n <= 100_000 ? n : info.minuteDefault;
}

/** Os provedores que o criador liberou, na ordem dele, sem repetir nem valor estranho; nunca vazio. */
export function creatorProviders(c: Pick<Creator, "avatarProviders">): AvatarProvider[] {
  const list = (Array.isArray(c.avatarProviders) ? c.avatarProviders : []).filter(isSellerProvider);
  const unique = [...new Set(list)];
  return unique.length ? unique : ["anam"];
}

/**
 * O avatar realista da Anam está pronto: a Anam configurada e o rosto e a voz do
 * criador. A sala ao vivo abre o vídeo com ele, e os vídeos de rosto e ombros são
 * gravados com ele (lib/render.ts, lib/recording.ts). lib/market.ts reexporta.
 */
export function hasLiveVideo<C extends Pick<Creator, "licenseActive" | "anamAvatarId" | "anamVoiceId">>(
  c: C,
): c is C & { anamAvatarId: string; anamVoiceId: string } {
  return anamConfigured() && Boolean(c.licenseActive && c.anamAvatarId && c.anamVoiceId);
}

/** O que providerReady lê do criador. */
export type ReadyCreator = Pick<
  Creator,
  "licenseActive" | "anamAvatarId" | "anamVoiceId" | "bodyPhotoKey" | "consentStatus" | "liveAvatar"
>;

/**
 * O provedor pode gravar um vídeo deste avatar agora? A Anam precisa do avatar
 * realista; o corpo inteiro (OmniHuman, Kling), da fal, da foto do corpo, do
 * consentimento, da licença e da voz do gênero.
 */
export function providerReady(c: ReadyCreator, p: AvatarProvider): boolean {
  if (p === "sync") return ownVideoReady(c);
  return PROVIDERS[p].format === "full_body" ? fullBodyReady(c) : hasLiveVideo(c);
}

/** Os provedores que o criador liberou e que podem gravar agora, na ordem dele. */
export function availableProviders(c: ReadyCreator & Pick<Creator, "avatarProviders">): AvatarProvider[] {
  return creatorProviders(c).filter((p) => providerReady(c, p));
}

/** Por que o provedor ainda não grava este avatar, para a tela do criador; null quando está pronto. */
export function providerMissing(c: ReadyCreator, p: AvatarProvider): string | null {
  if (providerReady(c, p)) return null;
  const full = PROVIDERS[p].format === "full_body";
  if (!(full ? falConfigured() : anamConfigured())) return "Indisponível no momento.";
  if (c.consentStatus !== "accepted") return "Precisa do vídeo de consentimento aceito.";
  if (!c.licenseActive) return "A licença está pausada.";
  if (!full) return "Falta o rosto realista: grave de novo.";
  if (!c.bodyPhotoKey) return "Precisa da foto do corpo: grave de novo.";
  if (!creatorVoice(c)) return "Falta a voz: clone a sua em Meu avatar → Sua voz.";
  return "Indisponível no momento.";
}

/** Um provedor como o navegador o mostra: tudo calculado no servidor. */
export interface ProviderChoice {
  id: AvatarProvider;
  label: string;
  description: string;
  /** Pede a foto do produto (corpo inteiro). */
  fullBody: boolean;
  /** Preço do minuto para quem vê, já formatado (ex.: "R$ 5,99"). */
  minutePrice: string;
}

/** O provedor com o preço do minuto já formatado. */
export function providerChoice(p: AvatarProvider, minutePrice: string): ProviderChoice {
  const info = PROVIDERS[p];
  return { id: p, label: info.label, description: info.description, fullBody: info.format === "full_body", minutePrice };
}
