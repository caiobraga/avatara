import type { MetadataRoute } from "next";
import { connection } from "next/server";
import type { Creator } from "@/db/schema";
import { sitemapEntries } from "@/lib/crawl";
import { listCreators } from "@/lib/market";
import { absoluteUrl } from "@/lib/site";

/**
 * /sitemap.xml: a home, o cadastro, "Licencie o seu avatar" e, para cada
 * criador com a licença ativa, o perfil e a sala ao vivo. Lê o banco na hora
 * (o build não tem o D1) e não semeia: só lista. Se o D1 falhar, sai só a
 * parte fixa.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection(); // fora do try: é o que tira a rota do build
  let creators: Creator[] = [];
  try {
    creators = await listCreators();
  } catch (err) {
    console.error(JSON.stringify({ event: "sitemap.creators_failed", error: String(err) }));
  }
  return sitemapEntries(creators, absoluteUrl);
}
