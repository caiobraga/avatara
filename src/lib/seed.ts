import { db } from "@/db";
import { creators, products, type LiveAvatarConfig } from "@/db/schema";
import { heygenConfigured, listPortugueseVoices } from "./heygen";
import { HOST_MODEL_URL } from "./looks";
import { DEMO_CONSENT_VERSION, PERSONAS } from "./personas";

export { NICHES } from "./personas";

/**
 * Influenciadores de demonstração, prontos para conversar. As personas são
 * fictícias. O corpo 3D é o mesmo modelo base CC0 (MPFB/MakeHuman), com roupa,
 * cabelo, fundo e voz próprios. Ids fixos: rodar de novo atualiza, não duplica.
 */

/** Cria ou atualiza os avatares de demonstração e seus produtos. Seguro rodar várias vezes. */
export async function seedDemoData(): Promise<void> {
  let femaleVoice: string | null = null;
  if (heygenConfigured()) {
    const voices = await listPortugueseVoices().catch(() => []);
    femaleVoice = voices.find((v) => v.gender?.toLowerCase() === "female")?.id ?? voices[0]?.id ?? null;
  }
  const now = new Date().toISOString();

  for (const p of PERSONAS) {
    const id = `demo-${p.slug}`;
    const liveAvatar: LiveAvatarConfig = {
      kind: "3d",
      modelUrl: HOST_MODEL_URL,
      body: "F",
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
      imageUrl: `/avatars/${p.slug}.png`,
      previewVideoUrl: null,
      liveAvatar,
      heygenAvatarId: null,
      heygenVoiceId: femaleVoice,
      priceCents: p.priceCents,
      blockedCategories: p.blocked,
      demo: true,
    };
    await db
      .insert(creators)
      .values({ id, ...values, consentAt: now, consentVersion: DEMO_CONSENT_VERSION })
      .onConflictDoUpdate({
        target: creators.id,
        set: { ...values, licenseActive: true },
      });

    for (const [i, prod] of p.products.entries()) {
      const pid = `${id}-${i + 1}`;
      const pv = { ...prod, creatorId: id, sellerName: "Loja de demonstração", url: null, active: true };
      await db
        .insert(products)
        .values({ id: pid, ...pv })
        .onConflictDoUpdate({ target: products.id, set: pv });
    }
  }
}

export async function isEmpty(): Promise<boolean> {
  const rows = await db.select({ id: creators.id }).from(creators).limit(1);
  return rows.length === 0;
}
