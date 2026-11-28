import { eq, inArray, and, not } from "drizzle-orm";
import { db } from "@/db";
import { creators, products, type LiveAvatarConfig } from "@/db/schema";
import { anamConfigured, getAvatar, listVoices } from "./anam";
import { heygenConfigured, listPortugueseVoices } from "./heygen";
import { PLACEHOLDER_PORTRAIT } from "./looks";
import { copyToBlob } from "./media";
import { DEMO_CONSENT_VERSION, PERSONAS, type Persona } from "./personas";

export { NICHES } from "./personas";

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

async function pickVoices(): Promise<{ F: string | null; M: string | null }> {
  const fromEnv = { F: process.env.ANAM_VOICE_FEMALE || null, M: process.env.ANAM_VOICE_MALE || null };
  if (fromEnv.F && fromEnv.M) return fromEnv;
  const [f, m] = await Promise.all([
    fromEnv.F ? Promise.resolve([]) : listVoices("female").catch(() => []),
    fromEnv.M ? Promise.resolve([]) : listVoices("male").catch(() => []),
  ]);
  return { F: fromEnv.F ?? f[0]?.id ?? null, M: fromEnv.M ?? m[0]?.id ?? null };
}

/** Retrato e vídeo parado realistas, copiados para o R2. */
async function realisticMedia(slug: string, avatarId: string) {
  try {
    const a = await getAvatar(avatarId);
    const image = a.portraitImageUrl ?? a.imageUrl;
    const [imageUrl, idleUrl] = await Promise.all([
      image ? copyToBlob(`avatars/${slug}-${avatarId}.jpg`, image) : null,
      a.idleVideoUrl ? copyToBlob(`avatars/${slug}-${avatarId}-idle.mp4`, a.idleVideoUrl) : null,
    ]);
    return { imageUrl, idleUrl };
  } catch (err) {
    console.error(JSON.stringify({ event: "seed.anam_media_failed", slug, error: String(err) }));
    return { imageUrl: null, idleUrl: null };
  }
}

/** Cria ou atualiza os avatares de demonstração e seus produtos. Seguro rodar várias vezes. */
export async function seedDemoData(): Promise<void> {
  const anam = anamConfigured();
  const voices = anam ? await pickVoices() : { F: null, M: null };
  let heygenVoice: string | null = null;
  if (heygenConfigured()) {
    const vs = await listPortugueseVoices().catch(() => []);
    heygenVoice = vs.find((v) => v.gender?.toLowerCase() === "female")?.id ?? vs[0]?.id ?? null;
  }
  const existing = new Map(
    (await db.select().from(creators).where(eq(creators.demo, true))).map((c) => [c.id, c]),
  );
  const now = new Date().toISOString();

  for (const p of PERSONAS) {
    const id = `demo-${p.slug}`;
    const avatarId = avatarIdFor(p);
    const before = existing.get(id);
    // Só baixa a mídia de novo se o rosto mudou ou ainda não foi copiada.
    const needsMedia =
      anam && (!before || before.anamAvatarId !== avatarId || before.imageUrl === PLACEHOLDER_PORTRAIT);
    const media = needsMedia ? await realisticMedia(p.slug, avatarId) : null;
    const voiceId = voices[p.gender];
    const realtime = Boolean(anam && voiceId);

    const liveAvatar: LiveAvatarConfig = {
      kind: realtime ? "anam" : "voice",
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
      heygenVoiceId: heygenVoice,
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

/**
 * Na primeira visita (banco vazio) ou quando a Anam acabou de ser configurada,
 * cria os influenciadores sozinho: o site abre pronto.
 */
export async function ensureSeeded(): Promise<void> {
  const demos = await db
    .select({ id: creators.id, anamAvatarId: creators.anamAvatarId, licenseActive: creators.licenseActive })
    .from(creators)
    .where(eq(creators.demo, true));
  const active = demos.filter((d) => d.licenseActive);
  const missing = active.length < PERSONAS.length;
  const needsRealtime = anamConfigured() && active.some((d) => !d.anamAvatarId);
  if (missing || needsRealtime) await seedDemoData();
}

export async function isEmpty(): Promise<boolean> {
  const rows = await db.select({ id: creators.id }).from(creators).limit(1);
  return rows.length === 0;
}
