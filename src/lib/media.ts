import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { AnamAvatar } from "./anam";
import { PORTRAIT_WIDTHS, portraitVariantKey } from "./portrait";

/**
 * Copia um arquivo de uma URL temporária (retrato e vídeo parado da Anam, que
 * expiram) para o R2, que é permanente. Devolve a URL
 * pública, ou null se o R2 não estiver configurado ou a cópia falhar.
 */
export async function copyToBlob(key: string, url: string): Promise<string | null> {
  const bucket = getCloudflareContext().env.MEDIA;
  const base = process.env.MEDIA_PUBLIC_URL;
  if (!bucket || !base) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok || !res.body) throw new Error(`download ${res.status}`);
    const len = Number(res.headers.get("content-length"));
    // Em streaming quando o tamanho é conhecido, sem carregar o arquivo inteiro na
    // memória. pipeThrough repassa um erro do download ao bucket.put, e o catch o pega.
    const body =
      len > 0 && !res.headers.get("content-encoding")
        ? res.body.pipeThrough(new FixedLengthStream(len))
        : await res.arrayBuffer();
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

/** Lê um arquivo do R2 em streaming, para servir pela nossa origem; null se não existe ou sem R2. */
export async function streamBlob(key: string): Promise<{ body: ReadableStream; size: number; contentType: string } | null> {
  const bucket = getCloudflareContext().env.MEDIA;
  if (!bucket) return null;
  const obj = await bucket.get(key);
  if (!obj) return null;
  return { body: obj.body, size: obj.size, contentType: obj.httpMetadata?.contentType ?? "application/octet-stream" };
}

/** Diz se o arquivo existe no R2 (false sem R2). */
export async function blobExists(key: string): Promise<boolean> {
  const bucket = getCloudflareContext().env.MEDIA;
  return bucket ? (await bucket.head(key)) !== null : false;
}

/** O tamanho do arquivo no R2, em bytes (null se não existe ou sem R2). */
export async function blobSize(key: string): Promise<number | null> {
  const bucket = getCloudflareContext().env.MEDIA;
  const head = bucket ? await bucket.head(key) : null;
  return head ? head.size : null;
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

/**
 * Apaga arquivos do R2. Chaves nulas são ignoradas; uma falha só vai para o log.
 * Um retrato sai junto com as versões menores dele (lib/portrait), que também mostram o rosto.
 */
export async function deleteBlobs(keys: (string | null | undefined)[]): Promise<void> {
  const bucket = getCloudflareContext().env.MEDIA;
  const list = keys
    .filter((k): k is string => Boolean(k))
    .flatMap((k) => [k, ...PORTRAIT_WIDTHS.map((w) => portraitVariantKey(k, w)).filter((v): v is string => v !== null)]);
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

/** Diz se a URL é da nossa cópia no R2 (o mesmo prefixo que copyToBlob devolve). */
export function isStoredMedia(url: string): boolean {
  const base = process.env.MEDIA_PUBLIC_URL;
  if (!base) return false;
  return url.startsWith(`${base.replace(/\/$/, "")}/`);
}

/**
 * Copia o retrato e o vídeo parado do avatar para o R2: os links da Anam
 * expiram em 1 hora. Cada URL é null se não houver mídia ou a cópia falhar.
 */
export async function copyAvatarMedia(
  slug: string,
  a: AnamAvatar,
): Promise<{ imageUrl: string | null; idleUrl: string | null }> {
  const image = a.portraitImageUrl ?? a.imageUrl;
  const [imageUrl, idleUrl] = await Promise.all([
    image ? copyToBlob(`avatars/${slug}-${a.id}.jpg`, image) : null,
    a.idleVideoUrl ? copyToBlob(`avatars/${slug}-${a.id}-idle.mp4`, a.idleVideoUrl) : null,
  ]);
  return { imageUrl, idleUrl };
}
