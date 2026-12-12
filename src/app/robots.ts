import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { robotsFile } from "@/lib/crawl";
import { absoluteUrl } from "@/lib/site";

/**
 * /robots.txt: as páginas públicas abertas a todo robô, os de IA nomeados, e
 * as áreas privadas fechadas (lib/crawl.ts). Na hora da requisição, para o
 * endereço do sitemap vir do APP_URL do Worker, nunca do ambiente do build.
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return robotsFile(absoluteUrl("/sitemap.xml"));
}
