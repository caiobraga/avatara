import { db } from "@/db";
import { creators, orders, usage } from "@/db/schema";
import { heygenConfigured, listPortugueseVoices, listPublicLooks, type AvatarLook } from "./heygen";
import { CONSENT_VERSION, newId } from "./market";

/**
 * Criadores de demonstração. As personas (nome, @, estilo) são fictícias. Com
 * HEYGEN_API_KEY, cada persona usa um avatar público da HeyGen (licenciado por
 * ela); sem a chave, usa uma ilustração, e o vídeo não é gerado.
 */

export const NICHES = ["beleza", "moda", "casa", "tecnologia", "fitness", "família", "pets"] as const;

const PERSONAS = [
  {
    name: "Lu Beleza",
    handle: "@lubeleza",
    gender: "female",
    niches: ["beleza", "moda"],
    bio: "Skincare sem frescura e maquiagem que dura o dia todo.",
    voiceStyle: "Animada e próxima, fala rápido, chama o público de 'gente' e 'amiga', ri de si mesma.",
    priceCents: 14900,
    blocked: ["bebidas alcoólicas"],
  },
  {
    name: "Rafa Tech",
    handle: "@rafatech",
    gender: "male",
    niches: ["tecnologia"],
    bio: "Gadgets que valem o preço, testados com calma.",
    voiceStyle: "Didático e direto, explica em linguagem simples, compara preço e especificação sem exagero.",
    priceCents: 19900,
    blocked: [],
  },
  {
    name: "Dona Neide",
    handle: "@cozinhadaneide",
    gender: "female",
    niches: ["casa", "família"],
    bio: "Cozinha prática e casa organizada, do jeito de vó.",
    voiceStyle: "Acolhedora, jeito de avó, dá uma dica de uso no meio da fala, termina com carinho.",
    priceCents: 12900,
    blocked: ["bebidas alcoólicas", "eletrônicos"],
  },
  {
    name: "Bruno Move",
    handle: "@brunomove",
    gender: "male",
    niches: ["fitness", "moda"],
    bio: "Treino em casa e roupa que aguenta o tranco.",
    voiceStyle: "Energético e motivador, frases curtas, fala de rotina e conforto, nunca promete resultado no corpo.",
    priceCents: 17900,
    blocked: ["suplementos"],
  },
  {
    name: "Mari Mãe",
    handle: "@marimae",
    gender: "female",
    niches: ["família", "casa", "pets"],
    bio: "Maternidade real: o que facilita a rotina de verdade.",
    voiceStyle: "Calma e prática, fala como quem divide uma descoberta com outra mãe, foca em segurança e praticidade.",
    priceCents: 14900,
    blocked: [],
  },
  {
    name: "Kai Style",
    handle: "@kaistyle",
    gender: "male",
    niches: ["moda", "beleza"],
    bio: "Tendência que cabe no bolso.",
    voiceStyle: "Descolado e um pouco irônico, fala de tendência e combinação de peças, gírias leves.",
    priceCents: 16900,
    blocked: [],
  },
] as const;

function illustration(seed: string): string {
  return `https://api.dicebear.com/9.x/notionists/svg?seed=${encodeURIComponent(seed)}&backgroundColor=ffd5dc,c0aede,d1f4d9,ffdfbf,b6e3f4`;
}

export async function seedDemoCreators(): Promise<number> {
  let looks: AvatarLook[] = [];
  let voices: { id: string; gender: string | null }[] = [];
  if (heygenConfigured()) {
    [looks, voices] = await Promise.all([
      listPublicLooks(50).catch(() => []),
      listPortugueseVoices().catch(() => []),
    ]);
    looks = looks.filter((l) => l.previewImageUrl);
  }
  const used = new Set<string>();
  const pick = <T extends { id: string; gender: string | null }>(list: T[], gender: string) => {
    const found =
      list.find((x) => !used.has(x.id) && x.gender?.toLowerCase() === gender) ??
      list.find((x) => !used.has(x.id));
    if (found) used.add(found.id);
    return found ?? null;
  };

  const rows = PERSONAS.map((p) => {
    const look = pick(looks, p.gender);
    const voice = pick(voices, p.gender);
    return {
      id: newId(),
      name: p.name,
      handle: p.handle,
      bio: p.bio,
      niches: [...p.niches],
      voiceStyle: p.voiceStyle,
      imageUrl: look?.previewImageUrl ?? illustration(p.handle),
      previewVideoUrl: look?.previewVideoUrl ?? null,
      heygenAvatarId: look?.id ?? null,
      heygenVoiceId: voice?.id ?? look?.defaultVoiceId ?? null,
      priceCents: p.priceCents,
      blockedCategories: [...p.blocked],
      autoApprove: false,
      licenseActive: true,
      consentAt: new Date().toISOString(),
      consentVersion: CONSENT_VERSION,
      demo: true,
    };
  });
  await db.insert(creators).values(rows);
  return rows.filter((r) => r.heygenAvatarId).length;
}

export async function isEmpty(): Promise<boolean> {
  const rows = await db.select({ id: creators.id }).from(creators).limit(1);
  return rows.length === 0;
}

export async function resetData(): Promise<void> {
  await db.delete(orders);
  await db.delete(creators);
  await db.delete(usage);
}
