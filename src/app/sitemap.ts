import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { listCreators } from "@/lib/market";
import { absoluteUrl } from "@/lib/site";

/**
 * sitemap.xml: a home, o cadastro de criador, o llms.txt e o llms-full.txt e, de cada criador com licença
 * ativa, o perfil e a sala ao vivo. Lê o D1 a cada pedido; se o banco falhar,
 * o sitemap sai só com as páginas fixas em vez de dar erro.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const pages: MetadataRoute.Sitemap = [
    { url: absoluteUrl("/"), changeFrequency: "daily", priority: 1 },
    { url: absoluteUrl("/criador/novo"), changeFrequency: "monthly", priority: 0.6 },
    { url: absoluteUrl("/llms.txt"), changeFrequency: "daily", priority: 0.5 },
    { url: absoluteUrl("/llms-full.txt"), changeFrequency: "daily", priority: 0.5 },
  ];
  const creators = await listCreators().catch((err) => {
    console.error(JSON.stringify({ event: "sitemap.creators_failed", error: String(err) }));
    return [];
  });
  for (const c of creators) {
    const image = absoluteUrl(c.imageUrl);
    pages.push(
      { url: absoluteUrl(`/avatares/${c.id}`), lastModified: c.consentAt, changeFrequency: "weekly", priority: 0.8, images: [image] },
      { url: absoluteUrl(`/ao-vivo/${c.id}`), lastModified: c.consentAt, changeFrequency: "weekly", priority: 0.7 },
    );
  }
  return pages;
}
