import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Copia um arquivo de uma URL temporária (vídeo da HeyGen, retrato e vídeo
 * parado da Anam, que expiram) para o R2, que é permanente. Devolve a URL
 * pública, ou null se o R2 não estiver configurado ou a cópia falhar.
 */
export async function copyToBlob(key: string, url: string): Promise<string | null> {
  const bucket = getCloudflareContext().env.MEDIA;
  const base = process.env.MEDIA_PUBLIC_URL;
  if (!bucket || !base) return null;
  try {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`download ${res.status}`);
    const len = Number(res.headers.get("content-length"));
    let body: ReadableStream | ArrayBuffer;
    if (len > 0 && !res.headers.get("content-encoding")) {
      // Em streaming, sem carregar o arquivo inteiro na memória.
      const fixed = new FixedLengthStream(len);
      void res.body.pipeTo(fixed.writable);
      body = fixed.readable;
    } else {
      body = await res.arrayBuffer();
    }
    await bucket.put(key, body, {
      httpMetadata: {
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        cacheControl: "public, max-age=31536000, immutable",
      },
    });
    return `${base.replace(/\/$/, "")}/${key}`;
  } catch (err) {
    console.error(JSON.stringify({ event: "media.copy_failed", key, error: String(err) }));
    return null;
  }
}

/** Grava um arquivo enviado no R2. Devolve a chave, ou null sem R2. */
export async function putBlob(key: string, data: Blob, contentType: string): Promise<string | null> {
  const bucket = getCloudflareContext().env.MEDIA;
  if (!bucket) return null;
  await bucket.put(key, await data.arrayBuffer(), { httpMetadata: { contentType } });
  return key;
}

/** URL pública de uma chave do R2 (ou null sem MEDIA_PUBLIC_URL). */
export function publicUrl(key: string): string | null {
  const base = process.env.MEDIA_PUBLIC_URL;
  return base ? `${base.replace(/\/$/, "")}/${key}` : null;
}

/** Chave do R2 de uma URL pública nossa (ou null se a URL é de fora). */
export function keyFromPublicUrl(url: string | null | undefined): string | null {
  const base = process.env.MEDIA_PUBLIC_URL?.replace(/\/$/, "");
  if (!url || !base || !url.startsWith(`${base}/`)) return null;
  return url.slice(base.length + 1);
}

/** Apaga arquivos do R2. Chaves nulas são ignoradas; uma falha só vai para o log. */
export async function deleteBlobs(keys: (string | null | undefined)[]): Promise<void> {
  const bucket = getCloudflareContext().env.MEDIA;
  const list = keys.filter((k): k is string => Boolean(k));
  if (!bucket || list.length === 0) return;
  try {
    await bucket.delete(list);
  } catch (err) {
    console.error(JSON.stringify({ event: "media.delete_failed", keys: list, error: String(err) }));
  }
}

/** Lê um arquivo do R2 (ou null sem R2 ou sem o arquivo). */
export async function getBlob(key: string): Promise<Blob | null> {
  const bucket = getCloudflareContext().env.MEDIA;
  if (!bucket) return null;
  const obj = await bucket.get(key);
  if (!obj) return null;
  return new Blob([await obj.arrayBuffer()], { type: obj.httpMetadata?.contentType ?? "application/octet-stream" });
}
