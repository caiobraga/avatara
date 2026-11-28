/** Leitura de variáveis de ambiente numéricas, com padrão seguro. */

/**
 * Inteiro não negativo de uma variável de ambiente. Vazia, ausente ou inválida
 * (texto, negativo, fração) vale o padrão: uma variável vazia nunca zera um teto.
 */
export function intEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}
