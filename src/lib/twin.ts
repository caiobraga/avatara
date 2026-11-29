import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { creatorConsents, creators, type Creator } from "@/db/schema";
import {
  HeyGenError,
  TWIN_BASE64_MAX_BYTES,
  createDigitalTwin,
  deleteDigitalTwin,
  getTwinState,
  heygenConfigured,
  requestTwinConsent,
  type TwinFootage,
} from "./heygen";
import { QuotaError, takeQuota } from "./guard";
import { appUrl } from "./market";
import { getBlob, publicUrl } from "./media";
import { TWIN_CONSENT_TTL_MS, twinFailureMessage, twinPhase } from "./twin-state";

/**
 * Gêmeo digital da HeyGen a partir do vídeo que o criador gravou no navegador
 * (o mesmo do consentimento: a frase e depois a fala livre). A HeyGen treina o
 * rosto e clona a voz; os vídeos de produto só usam o gêmeo quando o treino
 * termina e a pessoa confirma no link da própria HeyGen. Até lá, os vídeos
 * animam a foto. Só no servidor.
 */

export class TwinError extends Error {}

function dashboardUrl(creatorId: string): string {
  return `${appUrl()}/criador?id=${encodeURIComponent(creatorId)}`;
}

async function save(creatorId: string, patch: Partial<Creator>): Promise<void> {
  await db.update(creators).set(patch).where(eq(creators.id, creatorId));
}

/** Treina o gêmeo e abre o link de consentimento da HeyGen. Uma falha fica no painel, não derruba o cadastro. */
export async function startTwin(creator: Creator, video: Blob, videoKey: string | null): Promise<void> {
  if (!heygenConfigured()) return;
  const url = videoKey ? publicUrl(videoKey) : null;
  let footage: TwinFootage;
  if (video.size <= TWIN_BASE64_MAX_BYTES) footage = { kind: "bytes", data: video };
  else if (url) footage = { kind: "url", url };
  else {
    await save(creator.id, { twinStatus: "failed", twinError: "O vídeo ficou grande demais para a HeyGen. Grave de novo." });
    return;
  }
  try {
    const twin = await createDigitalTwin({
      name: `${creator.handle} (Avatara)`,
      footage,
      idempotencyKey: `twin-${creator.id}-${videoKey ?? video.size}`,
    });
    await save(creator.id, {
      twinStatus: "consent",
      twinGroupId: twin.groupId,
      twinLookId: twin.lookId,
      twinVoiceId: twin.voiceId,
      twinError: null,
      twinConsentUrl: null,
      twinConsentExpiresAt: null,
    });
    await openConsentLink(creator.id, twin.groupId);
  } catch (err) {
    console.error(JSON.stringify({ event: "twin.create_failed", creatorId: creator.id, error: String(err) }));
    await save(creator.id, {
      twinStatus: "failed",
      twinError:
        err instanceof HeyGenError
          ? `A HeyGen recusou o vídeo (${err.message}).`
          : "Não deu para mandar o vídeo para a HeyGen agora.",
    });
  }
}

/** Roda depois da resposta, como o chat: o envio do vídeo para a HeyGen não segura a tela da pessoa. */
export function startTwinInBackground(creator: Creator, video: Blob, videoKey: string | null): void {
  const work = startTwin(creator, video, videoKey);
  try {
    getCloudflareContext().ctx.waitUntil(work);
  } catch {
    void work;
  }
}

async function openConsentLink(creatorId: string, groupId: string): Promise<void> {
  const url = await requestTwinConsent(groupId, dashboardUrl(creatorId));
  await save(creatorId, {
    twinConsentUrl: url,
    twinConsentExpiresAt: new Date(Date.now() + TWIN_CONSENT_TTL_MS).toISOString(),
  });
}

/** Link novo de consentimento na HeyGen (o anterior vale 24 h e uma vez só). */
export async function renewTwinConsent(creatorId: string): Promise<void> {
  const [c] = await db.select().from(creators).where(eq(creators.id, creatorId));
  if (!c?.twinGroupId || c.twinStatus !== "consent") throw new TwinError("Este avatar não está esperando a confirmação na HeyGen.");
  try {
    await openConsentLink(c.id, c.twinGroupId);
  } catch (err) {
    // A HeyGen responde 400 quando o vídeo de confirmação já está em análise ou já foi aceito.
    throw new TwinError(err instanceof HeyGenError ? err.message : "Não deu para pedir um link novo agora.");
  }
}

/** Relê a HeyGen e, quando o gêmeo fica pronto, passa a usá-lo nos vídeos. Devolve o criador atualizado. */
export async function syncTwin(creator: Creator): Promise<Creator> {
  if (!heygenConfigured() || !creator.twinLookId || !creator.twinGroupId) return creator;
  if (creator.twinStatus !== "training" && creator.twinStatus !== "consent") return creator;
  let patch: Partial<Creator>;
  try {
    const state = await getTwinState(creator.twinLookId, creator.twinGroupId);
    const phase = twinPhase(state);
    patch = { twinStatus: phase, twinError: phase === "failed" ? twinFailureMessage(state) : null };
    if (phase === "ready") {
      Object.assign(patch, {
        heygenAvatarId: creator.twinLookId,
        heygenVoiceId: creator.twinVoiceId ?? creator.heygenVoiceId,
        twinConsentUrl: null,
        twinConsentExpiresAt: null,
      });
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "twin.sync_failed", creatorId: creator.id, error: String(err) }));
    return creator;
  }
  if (patch.twinStatus === creator.twinStatus && patch.twinError === creator.twinError) return creator;
  await save(creator.id, patch);
  return { ...creator, ...patch };
}

/** Tenta de novo com o último vídeo aceito (falha da HeyGen, ou cadastro conferido à mão). */
export async function retryTwin(creatorId: string): Promise<void> {
  const [c] = await db.select().from(creators).where(eq(creators.id, creatorId));
  if (!c || c.consentStatus !== "accepted") throw new TwinError("O avatar precisa do consentimento aceito antes.");
  if (c.twinStatus && c.twinStatus !== "failed") throw new TwinError("O avatar de vídeo já está a caminho.");
  if (!heygenConfigured()) throw new TwinError("A HeyGen não está configurada.");
  // Cada gêmeo novo é pago na HeyGen: o mesmo teto diário dos avatares novos.
  try {
    await takeQuota("avatar");
  } catch (err) {
    throw new TwinError(err instanceof QuotaError ? err.message : "Não deu agora. Tente de novo.");
  }
  const [last] = await db
    .select()
    .from(creatorConsents)
    .where(and(eq(creatorConsents.creatorId, creatorId), eq(creatorConsents.status, "accepted"), isNotNull(creatorConsents.videoKey)))
    .orderBy(desc(creatorConsents.createdAt))
    .limit(1);
  const video = last?.videoKey ? await getBlob(last.videoKey) : null;
  if (!last?.videoKey || !video) throw new TwinError("Não achamos o seu vídeo. Revogue e cadastre de novo para gravar outro.");
  await removeTwin(c);
  await startTwin(c, video, last.videoKey);
}

/** Apaga o gêmeo e a voz clonada na HeyGen. Uma falha só vai para o log, com os ids para apagar à mão. */
export async function removeTwin(c: Creator): Promise<void> {
  if (c.twinGroupId || c.twinVoiceId) {
    try {
      await deleteDigitalTwin(c.twinGroupId, c.twinVoiceId);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "twin.delete_failed",
          creatorId: c.id,
          groupId: c.twinGroupId,
          voiceId: c.twinVoiceId,
          error: String(err),
        }),
      );
    }
  }
  const usedTwin = c.twinLookId && c.heygenAvatarId === c.twinLookId;
  await save(c.id, {
    twinStatus: null,
    twinGroupId: null,
    twinLookId: null,
    twinVoiceId: null,
    twinError: null,
    twinConsentUrl: null,
    twinConsentExpiresAt: null,
    ...(usedTwin ? { heygenAvatarId: null, heygenVoiceId: null } : {}),
  });
}
