/**
 * Cliente da fal (fal.ai), só com fetch: a fila (submit, status, resultado) para
 * os trabalhos longos e a chamada direta para os curtos. Usada pelo vídeo de
 * corpo inteiro (lib/full-body.ts): a cena com o produto na mão, a voz e o
 * vídeo (OmniHuman ou Kling). Os pedidos não ficam no histórico da fal (`X-Fal-Store-IO: 0`):
 * levam o rosto e o corpo do criador. Só no servidor.
 * Docs: https://fal.ai/docs/model-apis/model-endpoints/queue
 */

const QUEUE = "https://queue.fal.run";
const RUN = "https://fal.run";

export class FalError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function falConfigured(): boolean {
  return Boolean(process.env.FAL_KEY);
}

function headers(): Record<string, string> {
  const key = process.env.FAL_KEY;
  if (!key) throw new FalError("FAL_KEY não configurada.");
  return {
    Authorization: `Key ${key}`,
    "Content-Type": "application/json",
    // Rosto e corpo do criador: nada fica no histórico de pedidos da fal.
    "X-Fal-Store-IO": "0",
    // Os arquivos gerados são copiados para o R2 logo depois; a cópia da fal pode sumir.
    "X-Fal-Object-Lifecycle-Preference": JSON.stringify({ expiration_duration_seconds: 86_400 }),
  };
}

/** Os endereços de status e resultado usam só dono/app do modelo (ex.: fal-ai/bytedance). */
export function falApp(model: string): string {
  return model.split("/").slice(0, 2).join("/");
}

async function call<T>(url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { ...headers(), ...init.headers }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new FalError(`fal: ${String(err)}`);
  }
  const text = await res.text();
  if (!res.ok) throw new FalError(`fal ${res.status}: ${text.slice(0, 300)}`, res.status);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new FalError("fal: resposta inválida.");
  }
}

/** Põe um trabalho na fila; devolve o id do pedido. */
export async function falSubmit(model: string, input: Record<string, unknown>): Promise<string> {
  const r = await call<{ request_id?: string }>(`${QUEUE}/${model}`, { method: "POST", body: JSON.stringify(input) });
  if (!r.request_id) throw new FalError("fal: a fila não devolveu o pedido.");
  return r.request_id;
}

export type FalJob<T> = { kind: "wait" } | { kind: "done"; output: T } | { kind: "failed"; reason: string };

/** Confere um trabalho da fila e, pronto, lê o resultado. */
export async function falPoll<T>(model: string, requestId: string): Promise<FalJob<T>> {
  const base = `${QUEUE}/${falApp(model)}/requests/${encodeURIComponent(requestId)}`;
  const s = await call<{ status?: string; error?: string | null }>(`${base}/status`);
  if (s.status !== "COMPLETED") return { kind: "wait" };
  if (s.error) return { kind: "failed", reason: String(s.error).slice(0, 300) };
  try {
    return { kind: "done", output: await call<T>(base) };
  } catch (err) {
    // A fila terminou, mas o resultado veio com erro (ex.: 422 de validação): falhou de vez.
    if (err instanceof FalError && err.status && err.status >= 400 && err.status < 500) {
      return { kind: "failed", reason: err.message };
    }
    throw err;
  }
}

/** Chamada direta, para trabalhos curtos (a voz): o resultado volta na mesma conexão. */
export async function falRun<T>(model: string, input: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
  return call<T>(`${RUN}/${model}`, { method: "POST", body: JSON.stringify(input) }, timeoutMs);
}

/** Uma imagem como data URI: a fal lê sem a imagem ter URL pública. */
export async function dataUri(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(bin)}`;
}
