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
