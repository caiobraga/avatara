import { eq, inArray, and, not } from "drizzle-orm";
import { db } from "@/db";
import { creators, products, type LiveAvatarConfig } from "@/db/schema";
import { anamConfigured, defaultVoice, getAvatar } from "./anam";
import { defaultHeygenVoice } from "./heygen";
import { PLACEHOLDER_PORTRAIT } from "./looks";
import { copyAvatarMedia } from "./media";
import { DEMO_CONSENT_VERSION, PERSONAS, type Persona } from "./personas";

/**
 * Influenciadores de demonstração. Personas fictícias com rosto e voz realistas
 * da Anam (avatares de banco licenciados, ou o id em ANAM_AVATAR_<SLUG>).
 * Retrato e vídeo parado são copiados para o R2, porque os links da Anam
 * expiram em 1 hora. Ids fixos: rodar de novo atualiza, não duplica.
 */

function envKey(slug: string): string {
  return `ANAM_AVATAR_${slug.toUpperCase()}`;
}

function avatarIdFor(p: Persona): string {
  return process.env[envKey(p.slug)] || p.anamAvatarId;
}

/** Retrato e vídeo parado realistas, copiados para o R2. */
async function realisticMedia(slug: string, avatarId: string) {
  try {
    return await copyAvatarMedia(slug, await getAvatar(avatarId));
  } catch (err) {
    console.error(JSON.stringify({ event: "seed.anam_media_failed", slug, error: String(err) }));
    return { imageUrl: null, idleUrl: null };
  }
}

/** Cria ou atualiza os avatares de demonstração e seus produtos. Seguro rodar várias vezes. */
export async function seedDemoData(): Promise<void> {
  const anam = anamConfigured();
  const [F, M] = anam ? await Promise.all([defaultVoice("F"), defaultVoice("M")]) : [null, null];
  const voices = { F, M };
  // Voz do vídeo HeyGen pelo gênero da persona (o Rafa não pode sair com voz de mulher).
  const [hF, hM] = await Promise.all([defaultHeygenVoice("F"), defaultHeygenVoice("M")]);
  const heygenVoices = { F: hF, M: hM };
  const existing = new Map(
    (await db.select().from(creators).where(eq(creators.demo, true))).map((c) => [c.id, c]),
  );
  const now = new Date().toISOString();

  // A mídia de todas as personas em paralelo, antes do laço. Só baixa de novo se o
  // rosto mudou ou ainda não foi copiada; realisticMedia já engole o erro, e o
  // Workers enfileira as conexões acima de 6.
  const medias = await Promise.all(
    PERSONAS.map((p) => {
      const before = existing.get(`demo-${p.slug}`);
      const avatarId = avatarIdFor(p);
      const needsMedia =
        anam && (!before || before.anamAvatarId !== avatarId || before.imageUrl === PLACEHOLDER_PORTRAIT);
      return needsMedia ? realisticMedia(p.slug, avatarId) : null;
    }),
  );

  for (const [idx, p] of PERSONAS.entries()) {
    const id = `demo-${p.slug}`;
    const avatarId = avatarIdFor(p);
    const before = existing.get(id);
    const media = medias[idx];
    // Uma lista de vozes que falhou agora não apaga a voz que já funcionava.
    const voiceId = voices[p.gender] ?? before?.anamVoiceId ?? null;
    const realtime = Boolean(anam && voiceId);

    const liveAvatar: LiveAvatarConfig = {
      gender: p.gender,
      look: p.look,
      pitch: p.pitch,
      rate: p.rate,
    };
    const values = {
      name: p.name,
      handle: p.handle,
      bio: p.bio,
      niches: p.niches,
      voiceStyle: p.voiceStyle,
      greeting: p.greeting,
      imageUrl: media?.imageUrl ?? before?.imageUrl ?? PLACEHOLDER_PORTRAIT,
      previewVideoUrl: media?.idleUrl ?? before?.previewVideoUrl ?? null,
      liveAvatar,
      heygenAvatarId: null,
      heygenVoiceId: heygenVoices[p.gender] ?? before?.heygenVoiceId ?? null,
      // O avatar fica gravado mesmo sem voz: assim needsMedia não baixa a mídia de novo a
      // cada conserto. Quem abre o vídeo ao vivo confere também a voz.
      anamAvatarId: anam ? avatarId : null,
      anamVoiceId: realtime ? voiceId : null,
      priceCents: p.priceCents,
      blockedCategories: p.blocked,
      demo: true,
    };
    await db
      .insert(creators)
      .values({ id, ...values, consentAt: now, consentVersion: DEMO_CONSENT_VERSION })
      .onConflictDoUpdate({ target: creators.id, set: { ...values, licenseActive: true } });

    for (const [i, prod] of p.products.entries()) {
      const pid = `${id}-${i + 1}`;
      const pv = { ...prod, creatorId: id, sellerName: "Loja de demonstração", url: null, active: true };
      await db.insert(products).values({ id: pid, ...pv }).onConflictDoUpdate({ target: products.id, set: pv });
    }
  }

  // Personas de demonstração que saíram da lista somem da vitrine.
  const current = PERSONAS.map((p) => `demo-${p.slug}`);
  await db
    .update(creators)
    .set({ licenseActive: false })
    .where(and(eq(creators.demo, true), not(inArray(creators.id, current))));
}

/** Já conferido neste isolate: as visitas seguintes não consultam o banco. */
let seededInIsolate = false;
/** Última tentativa de consertar a mídia ou a voz da Anam (ms). */
let lastRepair = 0;
const REPAIR_INTERVAL_MS = 10 * 60_000;

/**
 * Na primeira visita (banco vazio), quando a lista de personas mudou ou quando
 * falta o vídeo ao vivo da Anam (configurada agora, ou com falha na voz ou na
 * mídia), cria ou conserta os influenciadores sozinho: o site abre pronto.
 * A home chama esta função só por homeCreators, que já tem o próprio cache().
 * Não guardamos uma Promise entre requisições: no Workers, esperar I/O de outra
 * requisição pode falhar.
 */
export async function ensureSeeded(): Promise<void> {
  if (seededInIsolate) return;
  const demos = await db
    .select({
      id: creators.id,
      anamAvatarId: creators.anamAvatarId,
      anamVoiceId: creators.anamVoiceId,
      imageUrl: creators.imageUrl,
      licenseActive: creators.licenseActive,
    })
    .from(creators)
    .where(eq(creators.demo, true));
  const active = demos.filter((d) => d.licenseActive);
  const want = new Set(PERSONAS.map((p) => `demo-${p.slug}`));
  const activeIds = new Set(active.map((d) => d.id));
  const missing = [...want].some((id) => !activeIds.has(id)) || active.some((d) => !want.has(d.id));
  // Como na rota da sessão, sem avatar ou voz não há vídeo ao vivo; sem retrato real, a vitrine fica genérica.
  const needsRealtime =
    anamConfigured() &&
    active.some((d) => !d.anamAvatarId || !d.anamVoiceId || d.imageUrl === PLACEHOLDER_PORTRAIT);

  if (!missing && !needsRealtime) {
    seededInIsolate = true;
    return;
  }
  // Com a Anam fora do ar, o conserto não se repete a cada visita.
  if (!missing && Date.now() - lastRepair <= REPAIR_INTERVAL_MS) return;
  lastRepair = Date.now();
  // A próxima visita confere o banco de novo e só então marca o isolate.
  await seedDemoData();
}
