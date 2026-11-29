/**
 * O contrato da conversa ao vivo entre a rota /api/chat e a sala no navegador.
 * Sem imports de servidor: o componente cliente importa daqui os tipos e o
 * limite da mensagem, e o servidor reexporta pelo @/lib/chat.
 */

/** Tamanho máximo de uma mensagem do visitante, igual no formulário e na rota. */
export const MAX_MESSAGE_CHARS = 500;

/** Um evento do stream SSE: cada um chega como `data: <json>\n\n`. */
export type ChatEvent =
  | { type: "meta"; conversationId: string }
  | { type: "text"; delta: string }
  | { type: "product"; productId: string }
  | { type: "done" }
  | { type: "error"; message: string };
