import crypto from "node:crypto";

/**
 * Compara dois segredos em tempo constante. Compara bytes, não caracteres: um
 * texto multibyte com o mesmo número de caracteres não vira RangeError (500).
 */
export function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a, "utf8");
  const B = Buffer.from(b, "utf8");
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}
