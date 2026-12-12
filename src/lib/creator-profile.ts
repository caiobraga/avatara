/**
 * O perfil público do criador (nome, @, bio, nichos, jeito de falar e saudação)
 * e a licença por minuto: as mesmas regras no cadastro, na edição do perfil e na
 * validação por etapa do formulário. Só cálculo, sem banco: o navegador usa para
 * avisar antes de enviar, e o servidor confere de novo (app/actions.ts).
 */

import { parseBRLToCents } from "./money";
import { isNiche, type Niche } from "./personas";
import { LICENSE_MINUTE_MAX_CENTS, LICENSE_MINUTE_MIN_CENTS } from "./pricing";

export const NAME_MAX = 60;
export const BIO_MAX = 160;
export const VOICE_STYLE_MIN = 10;
export const VOICE_STYLE_MAX = 300;
export const GREETING_MAX = 200;
/** Bio de quem deixa o campo vazio. */
export const DEFAULT_BIO = "Criador no Avatara.";
export const LICENSE_RANGE = "A licença por minuto vai de R$ 1,00 a R$ 100,00.";

/** Os campos do perfil, como o formulário manda (texto cru). */
export interface CreatorProfileInput {
  name: string;
  bio: string;
  niches: readonly string[];
  voiceStyle: string;
  greeting: string;
}

/** O perfil pronto para gravar. */
export interface CreatorProfile {
  name: string;
  bio: string;
  niches: Niche[];
  voiceStyle: string;
  /** null: a sala ao vivo usa a saudação padrão. */
  greeting: string | null;
}

/** Qual campo deu erro: o formulário leva a pessoa até ele. */
export type ProfileField = "name" | "handle" | "bio" | "niches" | "voiceStyle" | "greeting" | "license" | "gender";
export type ProfileError = { error: string; field: ProfileField };

/** Espaços repetidos e quebras de linha viram um espaço só. */
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Erro do nome de criador, ou null. O nome entra no prompt da sala ao vivo: só letras, números e pontuação simples. */
export function nameError(raw: string): string | null {
  const name = raw.trim();
  if (name.length < 2) return "Qual é o seu nome de criador?";
  if (!/^[\p{L}\p{M}\p{N} .'&-]{2,60}$/u.test(name)) return "Use só letras, números e pontuação simples no nome.";
  return null;
}

/** Erro do @, ou null. */
export function handleError(raw: string): string | null {
  return /^@?[\w.]{2,30}$/.test(raw.trim()) ? null : "Use um @ válido, sem espaços.";
}

/** O @ como fica gravado: com @ e em minúsculas (o índice único não diferencia "@Lu" de "@lu" sozinho). */
export function normalizeHandle(raw: string): string {
  return `@${raw.trim().replace(/^@/, "").toLowerCase()}`;
}

/** Erro da saudação, ou null. Ela é falada na sala ao vivo: uma frase curta, sem marcação. */
export function greetingError(raw: string): string | null {
  const greeting = squash(raw);
  if (!greeting) return null;
  if (greeting.length > GREETING_MAX) return `A saudação vai até ${GREETING_MAX} caracteres.`;
  if (/[<>{}[\]\\`]/.test(greeting)) return "Escreva a saudação só com texto, sem símbolos como < > { }.";
  return null;
}

/** Licença por minuto digitada pelo criador, em centavos, ou null fora da faixa. */
export function parseLicenseCents(text: string): number | null {
  const cents = parseBRLToCents(text);
  return cents && cents >= LICENSE_MINUTE_MIN_CENTS && cents <= LICENSE_MINUTE_MAX_CENTS ? cents : null;
}

/**
 * Confere e limpa o perfil. Devolve o perfil ou o primeiro erro, com o campo.
 * Bio e jeito de falar são cortados no tamanho máximo, como sempre foram.
 */
export function parseCreatorProfile(input: CreatorProfileInput): { profile: CreatorProfile } | ProfileError {
  const name = input.name.trim();
  const nameProblem = nameError(name);
  if (nameProblem) return { error: nameProblem, field: "name" };
  const niches = [...new Set(input.niches.map(String).filter(isNiche))];
  if (niches.length === 0) return { error: "Escolha pelo menos um nicho.", field: "niches" };
  const voiceStyle = input.voiceStyle.trim();
  if (voiceStyle.length < VOICE_STYLE_MIN) return { error: "Descreva o seu jeito de falar.", field: "voiceStyle" };
  const greetingProblem = greetingError(input.greeting);
  if (greetingProblem) return { error: greetingProblem, field: "greeting" };
  const greeting = squash(input.greeting);
  return {
    profile: {
      name: name.slice(0, NAME_MAX),
      bio: (input.bio.trim() || DEFAULT_BIO).slice(0, BIO_MAX),
      niches,
      voiceStyle: voiceStyle.slice(0, VOICE_STYLE_MAX),
      greeting: greeting || null,
    },
  };
}
