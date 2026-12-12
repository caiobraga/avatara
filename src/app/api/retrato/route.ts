import { getCloudflareContext } from "@opennextjs/cloudflare";
import { isStoredMedia, keyFromPublicUrl } from "@/lib/media";
import { isPortraitWidth, portraitVariantKey } from "@/lib/portrait";

const IMMUTABLE = "public, max-age=31536000, immutable";

/**
 * O retrato do avatar numa largura menor (320, 480 ou 720 px, em WebP), para o srcset
 * da vitrine. Na primeira vez, o binding IMAGES reduz o original e a versão fica
 * no R2 (avatars/w<largura>/…); depois, é só leitura. Sem o binding, ou se a
 * redução falhar, devolve o original: a imagem nunca quebra.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const src = params.get("src") ?? "";
  const width = Number(params.get("w"));
  const key = isStoredMedia(src) ? keyFromPublicUrl(src) : null;
  const variantKey = key && isPortraitWidth(width) ? portraitVariantKey(key, width) : null;
  if (!key || !variantKey || key.includes("..")) return new Response("Não encontrado.", { status: 404 });

  const { env, ctx } = getCloudflareContext();
  const bucket = env.MEDIA;
  if (!bucket) return Response.redirect(src, 302);

  const ready = await bucket.get(variantKey);
  if (ready) return image(ready.body, ready.httpMetadata?.contentType ?? "image/webp", IMMUTABLE);

  const original = await bucket.get(key);
  // Sem o arquivo no binding (o R2 local do `next dev`), o original pela URL pública.
  if (!original) return Response.redirect(src, 302);
  const type = original.httpMetadata?.contentType ?? "image/jpeg";
  if (!env.IMAGES) return image(original.body, type, IMMUTABLE);

  const bytes = await original.arrayBuffer();
  try {
    const result = await env.IMAGES.input(new Blob([bytes]).stream())
      .transform({ width, fit: "scale-down" })
      .output({ format: "image/webp", quality: 78 });
    const small = await result.response().arrayBuffer();
    // Guarda sem segurar a resposta: a próxima visita já lê a versão pronta.
    ctx.waitUntil(
      bucket
        .put(variantKey, small, { httpMetadata: { contentType: "image/webp", cacheControl: IMMUTABLE } })
        .catch((err) => console.error(JSON.stringify({ event: "portrait.store_failed", key: variantKey, error: String(err) }))),
    );
    return image(small, "image/webp", IMMUTABLE);
  } catch (err) {
    // Cota do Images esgotada ou imagem inválida: serve o original e tenta de novo daqui a uma hora.
    console.error(JSON.stringify({ event: "portrait.resize_failed", key, error: String(err) }));
    return image(bytes, type, "public, max-age=3600");
  }
}

function image(body: BodyInit, type: string, cacheControl: string): Response {
  return new Response(body, {
    headers: { "Content-Type": type, "Cache-Control": cacheControl, "X-Content-Type-Options": "nosniff" },
  });
}
