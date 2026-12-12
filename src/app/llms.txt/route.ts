import { connection } from "next/server";
import type { Creator } from "@/db/schema";
import { llmsTxt } from "@/lib/crawl";
import { SITE_SUMMARY, siteFaqs } from "@/lib/geo";
import { listCreators } from "@/lib/market";
import { absoluteUrl, SITE_NAME } from "@/lib/site";

/**
 * /llms.txt (llmstxt.org): o resumo do Avatara, as páginas principais, os
 * avatares da vitrine e as perguntas frequentes, em Markdown, para as IAs.
 * Na hora da requisição: o banco e o preço do minuto (siteFaqs) vêm do Worker.
 * Se o D1 falhar, sai sem a lista de avatares.
 */
export async function GET(): Promise<Response> {
  await connection(); // fora do try: é o que tira a rota do build
  let creators: Creator[] | null = null;
  try {
    creators = await listCreators();
  } catch (err) {
    console.error(JSON.stringify({ event: "llms_txt.creators_failed", error: String(err) }));
  }
  const body = llmsTxt({ name: SITE_NAME, summary: SITE_SUMMARY, faqs: siteFaqs(), creators, url: absoluteUrl });
  return new Response(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // A versão sem avatares (D1 fora) fica pouco tempo no cache.
      "Cache-Control": creators ? "public, max-age=3600" : "public, max-age=60",
    },
  });
}
