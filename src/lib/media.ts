import { put } from "@vercel/blob";

/**
 * Copia um arquivo de uma URL temporária (ex.: vídeo assinado da HeyGen) para
 * o Vercel Blob, que é permanente. Sem BLOB_READ_WRITE_TOKEN, devolve null e o
 * app segue com a URL original.
 */
export async function copyToBlob(pathname: string, url: string): Promise<string | null> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return null;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok || !res.body) throw new Error(`download ${res.status}`);
    const blob = await put(pathname, res.body, {
      access: "public",
      contentType: res.headers.get("content-type") ?? "video/mp4",
      allowOverwrite: true,
    });
    return blob.url;
  } catch (err) {
    console.error(JSON.stringify({ event: "blob.copy_failed", pathname, error: String(err) }));
    return null;
  }
}
