import { describe, expect, it } from "vitest";
import { readSse } from "../src/lib/sse";

/** Um corpo de resposta que entrega os pedaços exatamente como dados. */
function body(...chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(encoder.encode(c));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const out: unknown[] = [];
  for await (const ev of readSse(stream)) out.push(ev);
  return out;
}

describe("readSse (stream da sala ao vivo)", () => {
  it("junta um evento partido em dois pedaços", async () => {
    expect(await collect(body('data: {"type":"te', 'xt","delta":"Oi"}\n\n'))).toEqual([{ type: "text", delta: "Oi" }]);
  });

  it("separa dois eventos que chegam num pedaço só", async () => {
    expect(await collect(body('data: {"type":"meta","conversationId":"c1"}\n\ndata: {"type":"done"}\n\n'))).toEqual([
      { type: "meta", conversationId: "c1" },
      { type: "done" },
    ]);
  });

  it("ignora bloco sem 'data: '", async () => {
    expect(await collect(body(": comentário\n\nevent: ping\n\ndata: {\"type\":\"done\"}\n\n"))).toEqual([{ type: "done" }]);
  });

  it("ignora JSON inválido e segue lendo", async () => {
    expect(await collect(body("data: {quebrado\n\ndata: {\"type\":\"done\"}\n\n"))).toEqual([{ type: "done" }]);
  });

  it("lê o último evento mesmo sem a linha vazia no fim", async () => {
    expect(await collect(body('data: {"type":"text","delta":"a"}\n\ndata: {"type":"done"}'))).toEqual([
      { type: "text", delta: "a" },
      { type: "done" },
    ]);
  });

  it("não quebra um caractere acentuado dividido entre pedaços", async () => {
    const bytes = new TextEncoder().encode('data: {"type":"text","delta":"ação"}\n\n');
    const cut = bytes.indexOf(0xc3) + 1; // no meio do "ç"
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, cut));
        controller.enqueue(bytes.slice(cut));
        controller.close();
      },
    });
    expect(await collect(stream)).toEqual([{ type: "text", delta: "ação" }]);
  });
});
