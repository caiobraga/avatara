/**
 * Categorias que o criador não divulga: o formulário manda uma por campo
 * (`blocked`), marcada num chip ou digitada em "Outra categoria".
 */

export const MAX_BLOCKED = 10;
export const MAX_BLOCKED_LENGTH = 40;

/** Sugestões comuns, além das proibidas para todos (essas não precisam ser marcadas). */
export const SUGGESTED_BLOCKED = [
  "bebidas alcoólicas",
  "suplementos",
  "eletrônicos",
  "cosméticos",
  "comida e delivery",
  "produtos infantis",
  "produtos para pets",
] as const;

const key = (s: string) => s.trim().toLocaleLowerCase("pt-BR");

/** Limpa, corta, tira repetidas (sem diferenciar maiúsculas) e guarda até 10. */
export function normalizeBlocked(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const s = String(v ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_BLOCKED_LENGTH);
    if (!s || seen.has(key(s))) continue;
    seen.add(key(s));
    out.push(s);
    if (out.length === MAX_BLOCKED) break;
  }
  return out;
}

export const sameCategory = (a: string, b: string) => key(a) === key(b);
