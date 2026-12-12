import { connection } from "next/server";
import { buildLlmsTxt, LLMS_HEADERS } from "@/lib/llms";
import { platformFeeBps } from "@/lib/money";
import { listPublicCreators } from "@/lib/public-pages";
import { siteUrl } from "@/lib/site";

/**
 * /llms.txt (https://llmstxt.org): o site em markdown para IAs, com o perfil e
 * a sala ao vivo de cada criador com licença ativa. Lê o D1 a cada pedido (a
 * borda guarda por uma hora); sem banco, sai só com as páginas fixas.
 */
export async function GET(): Promise<Response> {
  await connection();
  const creators = await listPublicCreators("llms");
  const body = buildLlmsTxt({ site: siteUrl(), creators, feeBps: platformFeeBps() });
  return new Response(body, { headers: LLMS_HEADERS });
}
