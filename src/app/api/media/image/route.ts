import { getBlob, isStoredMedia, keyFromPublicUrl } from "@/lib/media";

/**
 * O retrato do avatar pelo próprio site: o R2 público não manda CORS, e sem
 * isso o canvas do estúdio não pode desenhar a foto (fica "contaminado" e a
 * gravação sai sem imagem). Só serve imagens nossas da pasta avatars/.
 */
export async function GET(request: Request) {
  const url = new URL(request.url).searchParams.get("url") ?? "";
  const key = keyFromPublicUrl(url);
  if (!key || !key.startsWith("avatars/") || key.includes("..") || !isStoredMedia(url)) {
    return new Response("Não encontrado.", { status: 404 });
  }
  let blob = await getBlob(key);
  // Sem o arquivo no binding (ambiente local), busca na URL pública.
  if (!blob) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    blob = res?.ok ? await res.blob() : null;
  }
  if (!blob || !blob.type.startsWith("image/")) return new Response("Não encontrado.", { status: 404 });
  return new Response(blob, {
    headers: { "Content-Type": blob.type, "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
