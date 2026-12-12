import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { creatorConsents, creators, orders, type Creator, type CreatorConsent } from "@/db/schema";
import { AnamError, anamConfigured, createAvatarFromPhoto, defaultVoice, deleteAvatar } from "./anam";
import {
  CONSENT_LINK_TTL_MS,
  CONSENT_VERSION,
  checkConsentTranscript,
  hashConsentToken,
  missingMessage,
  newConsentCode,
  newConsentToken,
} from "./consent-check";
import { PLACEHOLDER_PORTRAIT } from "./looks";
import { QuotaError, takeQuota } from "./guard";
import { newId } from "./ids";
import { copyToBlob, deleteBlobs, keyFromPublicUrl, publicUrl, putBlob } from "./media";
import { deleteAllOutfits } from "./outfits";
import { deleteCreatorVideos } from "./videos";

/**
 * Consentimento em vídeo para licenciar o avatar: o cadastro fica "pending" e fora da vitrine até a própria pessoa
 * gravar um vídeo curto lendo o nome, a autorização e um código aleatório.
 * A foto do avatar sai de um quadro desse mesmo vídeo, então o rosto do avatar
 * é o de quem consentiu. Revogar apaga o rosto (Anam e R2), não só pausa.
 * Só no servidor.
 */

const WHISPER = "@cf/openai/whisper-large-v3-turbo";
const MAX_VIDEO_BYTES = 25_000_000;
const MAX_AUDIO_BYTES = 6_000_000;
const MAX_FRAME_BYTES = 4_500_000; // limite da Anam para a foto
/** Teto do envio inteiro (vídeo, áudio, foto e 1 MB para o multipart), conferido antes de ler o corpo. */
export const CONSENT_UPLOAD_MAX_BYTES = MAX_VIDEO_BYTES + MAX_AUDIO_BYTES + MAX_FRAME_BYTES + 1_000_000;

export class ConsentError extends Error {}

export function consentPath(token: string): string {
  return `/criador/consentimento/${token}`;
}

/** Abre um link novo (24 h, uso único). Links anteriores ainda abertos deixam de valer. */
export async function startConsent(creatorId: string, fullName: string): Promise<string> {
  await db
    .update(creatorConsents)
    .set({ status: "rejected", statusReason: "Trocado por um link novo." })
    .where(and(eq(creatorConsents.creatorId, creatorId), eq(creatorConsents.status, "waiting")));
  const { token, hash } = newConsentToken();
  await db.insert(creatorConsents).values({
    id: newId(),
    creatorId,
    tokenHash: hash,
    code: newConsentCode(),
    fullName: fullName.slice(0, 120),
    termsVersion: CONSENT_VERSION,
    expiresAt: new Date(Date.now() + CONSENT_LINK_TTL_MS).toISOString(),
  });
  return token;
}

/** Link novo para quem ainda não consentiu (o anterior expirou ou não passou). */
export async function restartConsent(creatorId: string): Promise<string> {
  const [creator] = await db.select().from(creators).where(eq(creators.id, creatorId));
  if (!creator || creator.consentStatus !== "pending") {
    throw new ConsentError("Este avatar não está esperando consentimento.");
  }
  const [last] = await db
    .select()
    .from(creatorConsents)
    .where(eq(creatorConsents.creatorId, creatorId))
    .orderBy(desc(creatorConsents.createdAt))
    .limit(1);
  return startConsent(creatorId, last?.fullName ?? creator.name);
}

export type ConsentLink =
  | { state: "open"; consent: CreatorConsent; creator: Creator }
  | { state: "expired" | "used" | "not_found"; creator?: Creator };

export async function getConsentLink(token: string): Promise<ConsentLink> {
  const [row] = await db
    .select({ consent: creatorConsents, creator: creators })
    .from(creatorConsents)
    .innerJoin(creators, eq(creators.id, creatorConsents.creatorId))
    .where(eq(creatorConsents.tokenHash, hashConsentToken(token)));
  if (!row) return { state: "not_found" };
  if (row.consent.status !== "waiting" || row.creator.consentStatus !== "pending") {
    return { state: "used", creator: row.creator };
  }
  if (new Date(row.consent.expiresAt).getTime() <= Date.now()) return { state: "expired", creator: row.creator };
  return { state: "open", consent: row.consent, creator: row.creator };
}

/** Situação mais recente do consentimento de um criador, para o painel. */
export async function latestConsent(creatorId: string): Promise<CreatorConsent | null> {
  const [row] = await db
    .select()
    .from(creatorConsents)
    .where(eq(creatorConsents.creatorId, creatorId))
    .orderBy(desc(creatorConsents.createdAt))
    .limit(1);
  return row ?? null;
}

export type ConsentResult =
  | { status: "accepted"; creatorId: string; notice?: string }
  | { status: "rejected"; reason: string; retryPath: string }
  | { status: "review"; creatorId: string };

function ext(type: string): string {
  if (type.includes("mp4")) return "mp4";
  if (type.includes("webm")) return "webm";
  if (type.includes("ogg")) return "ogg";
  return "bin";
}

async function transcribe(audio: Blob): Promise<string | null> {
  const ai = getCloudflareContext().env.AI;
  if (!ai) return null;
  const base64 = Buffer.from(await audio.arrayBuffer()).toString("base64");
  // Sem initial_prompt: dar o texto esperado ao modelo faria ele "ouvir" o que não foi dito.
  const out = await ai.run(WHISPER, { audio: base64, language: "pt", vad_filter: true });
  return (out as { text?: string }).text?.trim() ?? "";
}

/**
 * Recebe o vídeo do link. O link vale uma vez: a tentativa passa de "waiting"
 * para "checking" numa única escrita, e um segundo envio é recusado. Se a fala
 * não bater, nada é guardado e um link novo (com outro código) é aberto.
 */
export async function submitConsent(
  token: string,
  input: { video: Blob; audio: Blob | null; frame: Blob; ipHash: string | null; userAgent: string | null },
): Promise<ConsentResult> {
  const { video, audio, frame } = input;
  if (video.size === 0 || video.size > MAX_VIDEO_BYTES || !video.type.startsWith("video/")) {
    throw new ConsentError("O vídeo precisa ter até 25 MB.");
  }
  if (audio && (audio.size > MAX_AUDIO_BYTES || !audio.type.startsWith("audio/"))) {
    throw new ConsentError("O áudio veio num formato que não conseguimos ler.");
  }
  if (frame.size === 0 || frame.size > MAX_FRAME_BYTES || frame.type !== "image/jpeg") {
    throw new ConsentError("Não conseguimos tirar a foto do vídeo. Grave de novo.");
  }

  const now = new Date().toISOString();
  const [consent] = await db
    .update(creatorConsents)
    .set({ status: "checking", submittedAt: now, ipHash: input.ipHash, userAgent: input.userAgent?.slice(0, 300) })
    .where(
      and(
        eq(creatorConsents.tokenHash, hashConsentToken(token)),
        eq(creatorConsents.status, "waiting"),
        gt(creatorConsents.expiresAt, now),
      ),
    )
    .returning();
  if (!consent) throw new ConsentError("Este link já foi usado ou expirou. Peça um novo no painel.");
  try {
    return await checkAndStore(consent, { video, audio, frame });
  } catch (err) {
    // Uma falha nossa (R2, banco) não gasta o link: ele volta a esperar o vídeo.
    await db
      .update(creatorConsents)
      .set({ status: "waiting" })
      .where(and(eq(creatorConsents.id, consent.id), eq(creatorConsents.status, "checking")));
    throw err;
  }
}

async function checkAndStore(
  consent: CreatorConsent,
  { video, audio, frame }: { video: Blob; audio: Blob | null; frame: Blob },
): Promise<ConsentResult> {
  const [creator] = await db.select().from(creators).where(eq(creators.id, consent.creatorId));
  if (!creator || creator.consentStatus !== "pending") {
    throw new ConsentError("Este avatar não está esperando consentimento.");
  }

  let transcript: string | null;
  try {
    transcript = await transcribe(audio ?? video);
  } catch (err) {
    console.error(JSON.stringify({ event: "consent.transcribe_failed", consentId: consent.id, error: String(err) }));
    transcript = null;
  }

  const store = async () => {
    const base = `consents/${creator.id}/${consent.id}-${newId()}`;
    const [videoKey, frameKey] = await Promise.all([
      putBlob(`${base}.${ext(video.type)}`, video, video.type),
      putBlob(`${base}.jpg`, frame, "image/jpeg"),
    ]);
    return { videoKey, frameKey };
  };

  // Sem transcrição automática: guarda o vídeo para conferir à mão.
  if (transcript === null) {
    const keys = await store();
    await db
      .update(creatorConsents)
      .set({ ...keys, status: "review", statusReason: "Sem transcrição automática." })
      .where(eq(creatorConsents.id, consent.id));
    return { status: "review", creatorId: creator.id };
  }

  const check = checkConsentTranscript(transcript, consent.fullName, consent.code);
  if (!check.ok) {
    const reason = missingMessage(check.missing);
    await db
      .update(creatorConsents)
      .set({ status: "rejected", statusReason: reason, transcript: transcript.slice(0, 2000) })
      .where(eq(creatorConsents.id, consent.id));
    const next = await startConsent(creator.id, consent.fullName);
    return { status: "rejected", reason, retryPath: consentPath(next) };
  }

  const keys = await store();
  await db
    .update(creatorConsents)
    .set({ ...keys, status: "accepted", statusReason: null, transcript: transcript.slice(0, 2000) })
    .where(eq(creatorConsents.id, consent.id));
  // Cada rosto realista (Anam) é pago: o teto diário de avatares novos vale aqui.
  const paid = anamConfigured() ? await takeAvatarQuota(creator.id) : false;
  const notice = await activateAvatar(creator, frame, paid);
  return { status: "accepted", creatorId: creator.id, notice };
}

/**
 * Consentimento aceito: o quadro do vídeo vira a foto do avatar (e, com a Anam,
 * o rosto realista em tempo real), e o avatar entra na vitrine.
 */
/** Uma unidade do teto diário de avatares novos (por dia e por IP). Sem cota, só a foto. */
async function takeAvatarQuota(creatorId: string): Promise<boolean> {
  try {
    await takeQuota("avatar");
    return true;
  } catch (err) {
    if (!(err instanceof QuotaError)) {
      console.error(JSON.stringify({ event: "consent.quota_failed", creatorId, error: String(err) }));
    }
    return false;
  }
}

/** Chave da foto tirada do vídeo de consentimento: a revogação apaga a mesma chave. */
function consentPhotoKey(creator: Pick<Creator, "id" | "handle">): string {
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  return `avatars/${slug}-${creator.id}-foto.jpg`;
}

async function activateAvatar(creator: Creator, frame: Blob, paid: boolean): Promise<string | undefined> {
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  const photoKey = await putBlob(consentPhotoKey(creator), frame, "image/jpeg");
  const photoUrl = photoKey ? publicUrl(photoKey) : null;
  const gender = creator.liveAvatar?.gender ?? "F";
  const patch: Partial<Creator> = {
    consentStatus: "accepted",
    consentAt: new Date().toISOString(),
    consentVersion: CONSENT_VERSION,
    licenseActive: true,
    // Sem o rosto realista, a sala ao vivo mostra esta foto.
    imageUrl: photoUrl ?? creator.imageUrl,
  };
  let notice: string | undefined;

  if (anamConfigured() && !paid) {
    notice =
      "O consentimento valeu, mas o limite de avatares realistas de hoje acabou. Por enquanto, o avatar usa a " +
      "foto com voz e ainda não grava vídeos.";
  } else if (anamConfigured()) {
    try {
      const avatar = await createAvatarFromPhoto({ displayName: creator.name, photo: frame });
      const voice = await defaultVoice(gender);
      const image = avatar.portraitImageUrl ?? avatar.imageUrl;
      const [portrait, idle] = await Promise.all([
        image ? copyToBlob(`avatars/${slug}-${avatar.id}.jpg`, image) : null,
        avatar.idleVideoUrl ? copyToBlob(`avatars/${slug}-${avatar.id}-idle.mp4`, avatar.idleVideoUrl) : null,
      ]);
      Object.assign(patch, {
        anamAvatarId: avatar.id,
        anamVoiceId: voice,
        imageUrl: portrait ?? patch.imageUrl,
        previewVideoUrl: idle,
        liveAvatar: { ...creator.liveAvatar, gender },
      });
    } catch (err) {
      console.error(JSON.stringify({ event: "consent.avatar_failed", creatorId: creator.id, error: String(err) }));
      notice =
        err instanceof AnamError && err.status && err.status < 500
          ? "O consentimento valeu, mas a foto do vídeo não serviu para o rosto realista. O avatar usa a foto com voz."
          : "O consentimento valeu. O rosto realista não ficou pronto agora; o avatar usa a foto com voz.";
    }
  }

  await db.update(creators).set(patch).where(eq(creators.id, creator.id));
  return notice;
}

const REVOKED_ORDER_REASON = "O criador revogou a licença do avatar.";

/** A revogação já apagou tudo o que o criador e as tentativas de consentimento guardavam. */
function revokeCleanedUp(creator: Creator, attempts: CreatorConsent[]): boolean {
  return (
    creator.consentStatus === "revoked" &&
    !creator.anamAvatarId &&
    !creator.previewVideoUrl &&
    creator.imageUrl === PLACEHOLDER_PORTRAIT &&
    attempts.every((a) => !a.videoKey && !a.frameKey)
  );
}

/** Roda um passo da limpeza; uma falha vai para o log e não para os outros passos. */
async function cleanupStep(event: string, creatorId: string, fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.error(JSON.stringify({ event, creatorId, error: String(err) }));
  }
}

/**
 * Revoga a licença de vez (diferente de pausar): apaga o rosto na Anam, a foto,
 * o vídeo parado e os vídeos de consentimento no R2, e recusa os pedidos que
 * esperavam aprovação ou gravação. Fica só o registro de que houve consentimento
 * e revogação, com as datas (LGPD art. 8, § 5º, e art. 11). Os vídeos já
 * entregues aos vendedores não são apagados.
 *
 * Primeiro desliga a licença e recusa os pedidos numa escrita só: se algo falhar
 * depois, o avatar já não grava nem vende. Depois apaga o rosto, e só então
 * limpa os campos. Chamar de novo num avatar revogado termina a limpeza que
 * ficou pela metade; com tudo limpo, não faz nada.
 */
export async function revokeConsent(creatorId: string): Promise<void> {
  const [found] = await db.select().from(creators).where(eq(creators.id, creatorId));
  if (!found) throw new ConsentError("Criador não encontrado.");
  if (found.demo) throw new ConsentError("Este é um avatar de demonstração: a licença dele não pode ser revogada.");
  const attempts = await db.select().from(creatorConsents).where(eq(creatorConsents.creatorId, creatorId));
  if (revokeCleanedUp(found, attempts)) return;

  // 1. Licença desligada (compare-and-set no status lido) e pedidos recusados, na mesma transação.
  // Os pedidos só mudam se o avatar ficou mesmo revogado.
  const revoked = sql`exists (select 1 from ${creators} where ${creators.id} = ${creatorId} and ${creators.consentStatus} = 'revoked')`;
  const [switched] = await db.batch([
    db
      .update(creators)
      .set({ consentStatus: "revoked", licenseActive: false })
      .where(and(eq(creators.id, creatorId), eq(creators.consentStatus, found.consentStatus)))
      .returning({ id: creators.id }),
    db
      .update(orders)
      .set({ status: "rejected", statusReason: REVOKED_ORDER_REASON, recordingStartedAt: null, recordingTokenHash: null })
      .where(and(eq(orders.creatorId, creatorId), inArray(orders.status, ["awaiting_creator", "generating"]), revoked)),
  ]);
  let creator = found;
  if (switched.length === 0) {
    // Outra escrita mudou o status entre a leitura e a revogação: só segue se ela também revogou.
    const [fresh] = await db.select().from(creators).where(eq(creators.id, creatorId));
    if (fresh?.consentStatus !== "revoked") throw new ConsentError("O avatar mudou agora. Tente de novo.");
    creator = fresh;
  }

  // 2. Apaga o rosto. Os visuais extras são outros avatares com o mesmo rosto, e os
  // vídeos do estúdio mostram o rosto: saem junto. O id da Anam fica no log para apagar à mão.
  const avatarId = creator.anamAvatarId;
  if (avatarId) await cleanupStep("consent.anam_delete_failed", creatorId, () => deleteAvatar(avatarId));
  await cleanupStep("consent.outfits_delete_failed", creatorId, () => deleteAllOutfits(creatorId));
  await cleanupStep("consent.videos_delete_failed", creatorId, () => deleteCreatorVideos(creatorId));
  await cleanupStep("consent.blobs_delete_failed", creatorId, () =>
    deleteBlobs([
      keyFromPublicUrl(creator.imageUrl),
      keyFromPublicUrl(creator.previewVideoUrl),
      // A foto do quadro do consentimento fica no R2 mesmo depois de o retrato da Anam tomar o lugar dela.
      consentPhotoKey(creator),
      ...attempts.flatMap((a) => [a.videoKey, a.frameKey]),
    ]),
  );

  // 3. Limpa os campos. Uma nova tentativa (revoked com campos ainda cheios) refaz os passos 2 e 3.
  const now = new Date().toISOString();
  await db.batch([
    db
      .update(creatorConsents)
      .set({ videoKey: null, frameKey: null, revokedAt: sql`coalesce(${creatorConsents.revokedAt}, ${now})` })
      .where(eq(creatorConsents.creatorId, creatorId)),
    db
      .update(creatorConsents)
      .set({ status: "rejected", statusReason: "Licença revogada." })
      .where(
        and(eq(creatorConsents.creatorId, creatorId), inArray(creatorConsents.status, ["waiting", "checking", "review"])),
      ),
    db
      .update(creators)
      .set({
        anamAvatarId: null,
        anamVoiceId: null,
        imageUrl: PLACEHOLDER_PORTRAIT,
        previewVideoUrl: null,
        liveAvatar: { ...creator.liveAvatar, gender: creator.liveAvatar?.gender ?? "F" },
      })
      .where(and(eq(creators.id, creatorId), eq(creators.consentStatus, "revoked"))),
  ]);
}
