/** O que o roteiro e a sala ao vivo dividem sobre o Claude: modelo, beta e configuração. */

export const CLAUDE_MODEL = "claude-opus-5-5";

/** Se um classificador recusar por engano, a API tenta em outro modelo. */
export const SERVER_FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** Há credencial do Claude configurada (chave de API ou token). */
export function claudeConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}
