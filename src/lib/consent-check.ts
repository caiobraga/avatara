/**
 * Regras puras do vídeo de consentimento (sem banco nem rede, para testar):
 * o texto que a pessoa lê, o código aleatório e a conferência da transcrição.
 * Como na HeyGen, a conferência é pelo sentido: palavras um pouco diferentes
 * passam, mas o nome, a autorização e o código precisam estar lá.
 */

import crypto from "node:crypto";

/** Versão dos termos que a pessoa aceita no cadastro e lê no vídeo. */
export const CONSENT_VERSION = "2026-11-28";

/** Validade do link de consentimento (a da HeyGen também é 24 h). */
export const CONSENT_LINK_TTL_MS = 24 * 60 * 60 * 1000;
/** Tempo máximo do vídeo, em segundos (a 1,2 Mbit/s, cabe nos 16 MB que a HeyGen aceita direto). */
export const CONSENT_MAX_SECONDS = 75;
/**
 * Tempo mínimo: a frase e a fala livre. A HeyGen pede pelo menos 15 s de fala
 * para treinar o gêmeo digital; 20 s dão folga.
 */
export const CONSENT_MIN_SECONDS = 20;

/** Código de 6 dígitos, sem repetir o mesmo dígito em seguida (fica mais fácil de ouvir). */
export function newConsentCode(): string {
  let code = "";
  while (code.length < 6) {
    const d = String(crypto.randomInt(0, 10));
    if (d !== code.at(-1)) code += d;
  }
  return code;
}

/** Token do link (vai só na URL) e o hash que fica no banco. */
export function newConsentToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(24).toString("base64url");
  return { token, hash: hashConsentToken(token) };
}

export function hashConsentToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** "481927" vira "4 8 1 9 2 7", para ler dígito por dígito. */
export function spacedCode(code: string): string {
  return code.split("").join(" ");
}

/** O texto que a pessoa lê em voz alta, olhando para a câmera. */
export function consentStatement(fullName: string, code: string): string {
  return (
    `Eu, ${fullName}, autorizo o Avatara a usar o meu rosto e a minha voz ` +
    `para criar o meu avatar de IA. O meu código é ${spacedCode(code)}.`
  );
}

/**
 * Depois da frase, a pessoa fala do jeito dela, como num vídeo de produto: é o
 * que a HeyGen usa para aprender o rosto, os gestos e a voz. Não é conferido.
 */
export function twinTalk(): string {
  return (
    "Oi, tudo bem? Hoje eu quero te mostrar um produto que entrou na minha rotina. " +
    "Olha só que acabamento bonito. É leve, prático e muito fácil de usar no dia a dia. " +
    "Eu testei por uma semana e gostei bastante. Se você também procura algo assim, " +
    "o link está aqui embaixo. Depois me conta o que achou!"
  );
}

const NUMBER_WORDS: Record<string, string> = {
  zero: "0",
  um: "1",
  uma: "1",
  dois: "2",
  duas: "2",
  tres: "3",
  quatro: "4",
  cinco: "5",
  seis: "6",
  meia: "6", // "meia" é seis ao ditar números no Brasil
  sete: "7",
  oito: "8",
  nove: "9",
};

/** Minúsculas, sem acento e sem pontuação. */
export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Todos os dígitos falados, em ordem ("quatro 8-1 nove" vira "4819"). */
export function spokenDigits(text: string): string {
  return normalize(text)
    .split(" ")
    .map((w) => (/^\d+$/.test(w) ? w : (NUMBER_WORDS[w] ?? "")))
    .join("");
}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** A transcrição tem o primeiro nome? Aceita um erro de letra em nomes de 4 letras ou mais. */
function saysName(words: string[], fullName: string): boolean {
  const first = normalize(fullName).split(" ")[0] ?? "";
  if (!first) return false;
  const tolerance = first.length >= 4 ? 1 : 0;
  return words.some((w) => editDistance(w, first) <= tolerance);
}

export type ConsentMissing = "name" | "authorization" | "code";

export interface ConsentCheck {
  ok: boolean;
  missing: ConsentMissing[];
}

/** Confere a transcrição do vídeo: o nome, a autorização e o código, nessa ordem de leitura. */
export function checkConsentTranscript(transcript: string, fullName: string, code: string): ConsentCheck {
  const words = normalize(transcript).split(" ");
  const missing: ConsentMissing[] = [];
  if (!saysName(words, fullName)) missing.push("name");
  if (!words.some((w) => w.startsWith("autoriz"))) missing.push("authorization");
  if (!spokenDigits(transcript).includes(code)) missing.push("code");
  return { ok: missing.length === 0, missing };
}

const MISSING_LABEL: Record<ConsentMissing, string> = {
  name: "o seu nome",
  authorization: "a frase \"autorizo o Avatara\"",
  code: "o código",
};

/** Mensagem para a pessoa gravar de novo. */
export function missingMessage(missing: ConsentMissing[]): string {
  const parts = missing.map((m) => MISSING_LABEL[m]);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} e ${parts.at(-1)}` : parts[0];
  return `Não conseguimos ouvir ${list}. Grave de novo, devagar e num lugar silencioso.`;
}
