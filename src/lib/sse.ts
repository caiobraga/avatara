/**
 * Leitor de Server-Sent Events para o navegador. Cada bloco termina em uma
 * linha vazia ("\n\n") e traz o JSON na linha `data: `. Um evento pode chegar
 * partido em vários pedaços da rede, ou vários eventos num pedaço só.
 */

/** Extrai o JSON de um bloco SSE. Bloco sem `data: ` ou com JSON inválido vira null. */
function parseBlock<T>(block: string): T | null {
  const line = block.split("\n").find((x) => x.startsWith("data: "));
  if (!line) return null;
  try {
    return JSON.parse(line.slice(6)) as T;
  } catch {
    return null;
  }
}

/** Lê o corpo da resposta e devolve os eventos na ordem em que chegam. */
export async function* readSse<T>(body: ReadableStream<Uint8Array>): AsyncGenerator<T> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const blocks = pending.split("\n\n");
      pending = blocks.pop() ?? "";
      for (const block of blocks) {
        const ev = parseBlock<T>(block);
        if (ev !== null) yield ev;
      }
    }
    // Bytes que sobraram no decodificador e um último evento sem "\n\n".
    pending += decoder.decode();
    for (const block of pending.split("\n\n")) {
      const ev = parseBlock<T>(block);
      if (ev !== null) yield ev;
    }
  } finally {
    reader.releaseLock();
  }
}
