import { getCloudflareContext } from "@opennextjs/cloudflare";
import { and, desc, eq, gt, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  creatorConsents,
  creators,
  orders,
  recordings,
  type ConsentPurpose,
  type Creator,
  type CreatorConsent,
} from "@/db/schema";
import {
  AnamError,
  anamConfigured,
  createAvatarFromPhoto,
  defaultVoice,
  deleteAvatar,
  deleteAvatarVideo,
  deleteVoice,
} from "./anam";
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
import { fitsPreserve } from "./portrait-photo";
import { QuotaError, takeQuota } from "./guard";
import { newId } from "./ids";
import { copyToBlob, deleteBlobs, keyFromPublicUrl, publicUrl, putBlob } from "./media";
import { liveVoiceAfter } from "./voice";

/**
 * Consentimento em vídeo para licenciar o avatar: o cadastro fica "pending" e fora da vitrine até a própria pessoa
 * gravar um vídeo curto lendo o nome, a autorização e um código aleatório.
 * A foto do avatar sai de um quadro desse mesmo vídeo, então o rosto do avatar
 * é o de quem consentiu. Um criador já licenciado pode gravar de novo para
 * refazer o rosto (purpose "new_face"): a mesma frase e o mesmo código, e o
 * rosto antigo só sai quando o novo fica pronto. Revogar apaga o rosto (Anam e
 * R2), não só pausa.
 * Só no servidor.
 */

const WHISPER = "@cf/openai/whisper-large-v3-turbo";
const MAX_VIDEO_BYTES = 25_000_000;
const MAX_AUDIO_BYTES = 6_000_000;
const MAX_FRAME_BYTES = 4_500_000; // limite da Anam para a foto
/** Teto do envio inteiro (vídeo, áudio, foto, foto do corpo e 1 MB para o multipart), conferido antes de ler o corpo. */
export const CONSENT_UPLOAD_MAX_BYTES = MAX_VIDEO_BYTES + MAX_AUDIO_BYTES + 2 * MAX_FRAME_BYTES + 1_000_000;

export class ConsentError extends Error {}

export function consentPath(token: string): string {
  return `/criador/consentimento/${token}`;
}

/** Abre um link novo (24 h, uso único). Links anteriores ainda abertos deixam de valer. */
export async function startConsent(
  creatorId: string,
  fullName: string,
  purpose: ConsentPurpose = "license",
): Promise<string> {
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
    purpose,
    expiresAt: new Date(Date.now() + CONSENT_LINK_TTL_MS).toISOString(),
  });
  return token;
}

/**
 * Link para um criador licenciado gravar de novo e refazer o rosto do avatar.
 * O avatar segue no ar com o rosto antigo até o novo ficar pronto.
 */
export async function startNewFace(creatorId: string): Promise<string> {
  const [creator] = await db.select().from(creators).where(eq(creators.id, creatorId));
  if (!creator || !canRefreshFace(creator)) throw new ConsentError("Este avatar não pode refazer o rosto agora.");
  const [last] = await db
    .select()
    .from(creatorConsents)
    .where(and(eq(creatorConsents.creatorId, creatorId), eq(creatorConsents.status, "accepted")))
    .orderBy(desc(creatorConsents.createdAt))
    .limit(1);
  return startConsent(creatorId, last?.fullName ?? creator.name, "new_face");
}

/** Só um avatar licenciado, de uma pessoa real (não de demonstração), refaz o rosto. */
export function canRefreshFace(c: Pick<Creator, "demo" | "consentStatus" | "licenseActive">): boolean {
  return !c.demo && c.consentStatus === "accepted" && c.licenseActive;
}

/** O link ainda serve para este criador? */
function linkFits(purpose: ConsentPurpose, creator: Creator): boolean {
  return purpose === "new_face" ? canRefreshFace(creator) : creator.consentStatus === "pending";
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
  if (row.consent.status !== "waiting" || !linkFits(row.consent.purpose, row.creator)) {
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
  input: {
    video: Blob;
    audio: Blob | null;
    frame: Blob;
    /** A foto do corpo, do fim do vídeo; opcional (a gravação pode acabar antes). */
    body?: Blob | null;
    ipHash: string | null;
    userAgent: string | null;
  },
): Promise<ConsentResult> {
  const { video, audio, frame } = input;
  // Uma foto do corpo fora do formato só fica de fora: o consentimento vale sem ela.
  const body =
    input.body && input.body.type === "image/jpeg" && input.body.size > 0 && input.body.size <= MAX_FRAME_BYTES
      ? input.body
      : null;
  if (video.size === 0 || video.size > MAX_VIDEO_BYTES || !video.type.startsWith("video/")) {
    throw new ConsentError("O vídeo precisa ter até 25 MB.");
  }
  if (audio && (audio.size > MAX_AUDIO_BYTES || !audio.type.startsWith("audio/"))) {
    throw new ConsentError("O áudio veio num formato que não conseguimos ler.");
  }
  if (frame.size === 0 || frame.size > MAX_FRAME_BYTES || (frame.type !== "image/jpeg" && frame.type !== "image/png")) {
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
    return await checkAndStore(consent, { video, audio, frame, body });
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
  { video, audio, frame, body }: { video: Blob; audio: Blob | null; frame: Blob; body: Blob | null },
): Promise<ConsentResult> {
  const [creator] = await db.select().from(creators).where(eq(creators.id, consent.creatorId));
  if (!creator || !linkFits(consent.purpose, creator)) {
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
      putBlob(`${base}.${frame.type === "image/png" ? "png" : "jpg"}`, frame, frame.type),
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
    const next = await startConsent(creator.id, consent.fullName, consent.purpose);
    return { status: "rejected", reason, retryPath: consentPath(next) };
  }

  const keys = await store();
  await db
    .update(creatorConsents)
    .set({ ...keys, status: "accepted", statusReason: null, transcript: transcript.slice(0, 2000) })
    .where(eq(creatorConsents.id, consent.id));
  // Cada rosto realista (Anam) é pago: o teto diário de avatares novos vale aqui.
  const paid = anamConfigured() ? await takeAvatarQuota(creator.id) : false;
  const notice =
    consent.purpose === "new_face" ? await replaceFace(creator, frame, paid) : await activateAvatar(creator, frame, paid);
  if (body) await saveBodyPhoto(creator, body);
  return { status: "accepted", creatorId: creator.id, notice };
}

/**
 * A foto do corpo vira a base dos vídeos de corpo inteiro (lib/full-body.ts).
 * Fica no R2 sem URL pública; a anterior é apagada.
 */
async function saveBodyPhoto(creator: Creator, body: Blob): Promise<void> {
  try {
    const key = await putBlob(`bodies/${creator.id}-${newId()}.jpg`, body, "image/jpeg");
    if (!key) return;
    await db.update(creators).set({ bodyPhotoKey: key }).where(eq(creators.id, creator.id));
    if (creator.bodyPhotoKey && creator.bodyPhotoKey !== key) await deleteBlobs([creator.bodyPhotoKey]);
  } catch (err) {
    console.error(JSON.stringify({ event: "consent.body_photo_failed", creatorId: creator.id, error: String(err) }));
  }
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

/** O rosto realista novo na Anam: o avatar, a voz e as cópias no R2 do retrato e do vídeo parado. */
interface RealisticFace {
  avatarId: string;
  voiceId: string | null;
  portraitUrl: string | null;
  idleUrl: string | null;
}

/**
 * Cria o avatar na Anam a partir da foto. Uma foto PNG de 1152×1152 vai no
 * modo "preserve" (a Anam usa os pixels como estão); se a Anam recusar, tenta
 * de novo no "auto", em que ela recorta e ajusta a foto.
 */
async function makeRealisticFace(creator: Creator, frame: Blob): Promise<RealisticFace> {
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  const preserve = fitsPreserve(frame.type, new Uint8Array(await frame.arrayBuffer()));
  let avatar;
  try {
    avatar = await createAvatarFromPhoto({
      displayName: creator.name,
      photo: frame,
      imageProcessing: preserve ? "preserve" : "auto",
    });
  } catch (err) {
    if (!preserve || !(err instanceof AnamError) || !err.status || err.status >= 500 || err.status === 429) throw err;
    console.error(JSON.stringify({ event: "consent.preserve_refused", creatorId: creator.id, error: String(err) }));
    avatar = await createAvatarFromPhoto({ displayName: creator.name, photo: frame, imageProcessing: "auto" });
  }
  const voiceId = await defaultVoice(creator.liveAvatar?.gender ?? "F");
  const image = avatar.portraitImageUrl ?? avatar.imageUrl;
  const [portraitUrl, idleUrl] = await Promise.all([
    image ? copyToBlob(`avatars/${slug}-${avatar.id}.jpg`, image) : null,
    avatar.idleVideoUrl ? copyToBlob(`avatars/${slug}-${avatar.id}-idle.mp4`, avatar.idleVideoUrl) : null,
  ]);
  return { avatarId: avatar.id, voiceId, portraitUrl, idleUrl };
}

async function savePhoto(creator: Creator, frame: Blob): Promise<string | null> {
  const slug = creator.handle.replace(/^@/, "").toLowerCase();
  const png = frame.type === "image/png";
  const key = await putBlob(`avatars/${slug}-${creator.id}-foto-${newId()}.${png ? "png" : "jpg"}`, frame, frame.type);
  return key ? publicUrl(key) : null;
}

/** A mensagem quando a Anam não fez o rosto. */
function faceFailedNotice(err: unknown, fallback: string): string {
  return err instanceof AnamError && err.status && err.status < 500
    ? `A foto do vídeo não serviu para o rosto realista. ${fallback}`
    : `O rosto realista não ficou pronto agora. ${fallback}`;
}

async function activateAvatar(creator: Creator, frame: Blob, paid: boolean): Promise<string | undefined> {
  const photoUrl = await savePhoto(creator, frame);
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
      const face = await makeRealisticFace(creator, frame);
      Object.assign(patch, {
        anamAvatarId: face.avatarId,
        ...liveVoiceAfter(creator, face.voiceId),
        imageUrl: face.portraitUrl ?? patch.imageUrl,
        previewVideoUrl: face.idleUrl,
        liveAvatar: { ...creator.liveAvatar, gender },
      });
    } catch (err) {
      console.error(JSON.stringify({ event: "consent.avatar_failed", creatorId: creator.id, error: String(err) }));
      notice = `O consentimento valeu. ${faceFailedNotice(err, "O avatar usa a foto com voz.")}`;
    }
  }

  await db.update(creators).set(patch).where(eq(creators.id, creator.id));
  return notice;
}

/**
 * Rosto novo para um avatar já licenciado. O consentimento é renovado; o rosto
 * só troca quando a Anam faz o novo, e então o antigo é apagado (Anam e R2).
 * Se não der, o avatar segue com o rosto antigo.
 */
async function replaceFace(creator: Creator, frame: Blob, paid: boolean): Promise<string | undefined> {
  const renewed = { consentAt: new Date().toISOString(), consentVersion: CONSENT_VERSION };
  const keep = "O avatar segue com o rosto de antes.";
  if (!anamConfigured() || !paid) {
    await db.update(creators).set(renewed).where(eq(creators.id, creator.id));
    return anamConfigured()
      ? `O limite de rostos novos de hoje acabou. ${keep} Tente de novo amanhã.`
      : `O rosto realista não está configurado neste site. ${keep}`;
  }
  let face: RealisticFace;
  try {
    face = await makeRealisticFace(creator, frame);
  } catch (err) {
    console.error(JSON.stringify({ event: "consent.new_face_failed", creatorId: creator.id, error: String(err) }));
    await db.update(creators).set(renewed).where(eq(creators.id, creator.id));
    return faceFailedNotice(err, keep);
  }
  await db
    .update(creators)
    .set({
      ...renewed,
      anamAvatarId: face.avatarId,
      ...liveVoiceAfter(creator, face.voiceId),
      imageUrl: face.portraitUrl ?? creator.imageUrl,
      previewVideoUrl: face.idleUrl,
    })
    .where(eq(creators.id, creator.id));
  // O rosto antigo sai da Anam e do R2 (as fotos que vieram dele).
  if (creator.anamAvatarId && creator.anamAvatarId !== face.avatarId) {
    await deleteAvatar(creator.anamAvatarId).catch((err) =>
      console.error(
        JSON.stringify({ event: "consent.old_face_delete_failed", creatorId: creator.id, avatarId: creator.anamAvatarId, error: String(err) }),
      ),
    );
  }
  await deleteBlobs([
    face.portraitUrl && creator.imageUrl !== face.portraitUrl ? keyFromPublicUrl(creator.imageUrl) : null,
    face.idleUrl ? keyFromPublicUrl(creator.previewVideoUrl) : null,
  ]);
  return "Rosto novo pronto: o avatar já aparece com ele na vitrine e na live.";
}

/**
 * Revoga a licença de vez (diferente de pausar): apaga o rosto na Anam, a foto,
 * o vídeo parado e os vídeos de consentimento no R2, e recusa os pedidos que
 * esperavam aprovação. Fica só o registro de que houve consentimento e
 * revogação, com as datas (LGPD art. 8, § 5º, e art. 11). Os vídeos já
 * entregues aos vendedores não são apagados.
 */
export async function revokeConsent(creatorId: string): Promise<void> {
  const [creator] = await db.select().from(creators).where(eq(creators.id, creatorId));
  if (!creator) throw new ConsentError("Criador não encontrado.");
  if (creator.demo) throw new ConsentError("Este é um avatar de demonstração: a licença dele não pode ser revogada.");
  if (creator.consentStatus === "revoked") return;

  if (creator.anamAvatarId) {
    try {
      await deleteAvatar(creator.anamAvatarId);
    } catch (err) {
      // O resto da revogação segue; o id fica no log para apagar à mão.
      console.error(
        JSON.stringify({ event: "consent.anam_delete_failed", creatorId, avatarId: creator.anamAvatarId, error: String(err) }),
      );
    }
  }

  // A voz clonada é dado biométrico, como o rosto. A da Anam (live) é apagada lá. A da
  // MiniMax (vídeos) não tem como ser apagada pela API: o id sai do banco, nada mais fala
  // nela, e a MiniMax apaga um clone que fica 7 dias sem falar.
  const liveClone = creator.anamStockVoiceId ? creator.anamVoiceId : null;
  if (liveClone) {
    try {
      await deleteVoice(liveClone);
    } catch (err) {
      console.error(JSON.stringify({ event: "consent.voice_delete_failed", creatorId, voiceId: liveClone, error: String(err) }));
    }
  }

  // As gravações do criador mostram o rosto e têm a voz dele: saem do R2 e do banco.
  const recs = await db
    .select({ id: recordings.id, key: recordings.videoKey })
    .from(recordings)
    .where(eq(recordings.creatorId, creatorId));
  if (recs.length > 0) {
    await deleteBlobs(recs.map((r) => r.key));
    await db.delete(recordings).where(eq(recordings.creatorId, creatorId));
  }

  const attempts = await db.select().from(creatorConsents).where(eq(creatorConsents.creatorId, creatorId));
  await deleteBlobs([
    keyFromPublicUrl(creator.imageUrl),
    keyFromPublicUrl(creator.previewVideoUrl),
    creator.bodyPhotoKey,
    creator.videoPhotoKey,
    keyFromPublicUrl(creator.lookPreviewUrl),
    keyFromPublicUrl(creator.voicePreviewUrl),
    ...attempts.flatMap((a) => [a.videoKey, a.frameKey]),
  ]);

  const now = new Date().toISOString();
  await db
    .update(creatorConsents)
    .set({ videoKey: null, frameKey: null, revokedAt: now })
    .where(eq(creatorConsents.creatorId, creatorId));
  await db
    .update(creatorConsents)
    .set({ status: "rejected", statusReason: "Licença revogada." })
    .where(and(eq(creatorConsents.creatorId, creatorId), inArray(creatorConsents.status, ["waiting", "checking", "review"])));
  await db
    .update(creators)
    .set({
      consentStatus: "revoked",
      licenseActive: false,
      anamAvatarId: null,
      anamVoiceId: null,
      anamStockVoiceId: null,
      falVoiceId: null,
      voicePreviewUrl: null,
      voiceClonedAt: null,
      imageUrl: PLACEHOLDER_PORTRAIT,
      previewVideoUrl: null,
      bodyPhotoKey: null,
      videoPhotoKey: null,
      lookJobId: null,
      lookPreviewUrl: null,
      liveAvatar: { ...creator.liveAvatar, gender: creator.liveAvatar?.gender ?? "F" },
    })
    .where(eq(creators.id, creatorId));
  await db
    .update(orders)
    .set({ status: "rejected", statusReason: "O criador revogou a licença do avatar." })
    .where(and(eq(orders.creatorId, creatorId), eq(orders.status, "awaiting_creator")));
  // Cenas com o produto na mão (corpo inteiro) de pedidos não entregues: têm o rosto e saem do R2.
  const scenes = await db
    .select({ id: orders.id, url: orders.sceneImageUrl })
    .from(orders)
    .where(and(eq(orders.creatorId, creatorId), isNotNull(orders.sceneImageUrl), ne(orders.status, "ready")));
  if (scenes.length > 0) {
    await deleteBlobs(scenes.map((o) => keyFromPublicUrl(o.url)));
    await db
      .update(orders)
      .set({ sceneImageUrl: null, sceneJobId: null })
      .where(inArray(orders.id, scenes.map((o) => o.id)));
  }
  // Vídeos próprios ainda não entregues: o vídeo e a amostra de voz que o criador mandou saem do R2.
  const sources = await db
    .select({ id: orders.id, video: orders.sourceVideoKey, audio: orders.sourceAudioKey })
    .from(orders)
    .where(and(eq(orders.creatorId, creatorId), ne(orders.status, "ready"), isNotNull(orders.sourceVideoKey)));
  if (sources.length > 0) {
    await deleteBlobs(sources.flatMap((o) => [o.video, o.audio]));
    await db
      .update(orders)
      .set({ sourceVideoKey: null, sourceAudioKey: null })
      .where(inArray(orders.id, sources.map((o) => o.id)));
  }
  // Vídeos que a Anam renderizava com este rosto: o arquivo sem selo sai do R2 e da Anam.
  const renders = await db
    .select({ id: orders.id, job: orders.renderJobId, key: orders.renderSourceKey })
    .from(orders)
    .where(and(eq(orders.creatorId, creatorId), eq(orders.status, "generating"), isNotNull(orders.renderJobId)));
  if (renders.length > 0) {
    await deleteBlobs(renders.map((r) => r.key));
    // Só os da Anam: os do OmniHuman (prefixo "fal:") somem sozinhos da fal em 1 dia.
    await Promise.all(
      renders.map((r) => (r.job && !r.job.startsWith("fal:") ? deleteAvatarVideo(r.job).catch(() => undefined) : undefined)),
    );
    await db
      .update(orders)
      .set({ status: "failed", statusReason: "O criador revogou a licença do avatar.", renderSourceKey: null })
      .where(inArray(orders.id, renders.map((r) => r.id)));
  }
  // Lives liberadas com minutos sobrando não vão mais ao ar: a parte não usada é devolvida.
  await db
    .update(orders)
    .set({
      statusReason: "O criador revogou a licença do avatar. Vamos devolver o valor dos minutos que sobraram.",
    })
    .where(
      and(
        eq(orders.creatorId, creatorId),
        eq(orders.kind, "live"),
        eq(orders.status, "ready"),
        sql`${orders.billedMinutes} * 60 > ${orders.liveUsedSeconds}`,
      ),
    );
}
