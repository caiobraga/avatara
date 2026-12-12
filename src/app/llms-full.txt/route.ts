import { connection } from "next/server";
import { buildLlmsFullTxt, LLMS_HEADERS } from "@/lib/llms";
import { platformFeeBps } from "@/lib/money";
import { listPublicCreators } from "@/lib/public-pages";
import { siteUrl } from "@/lib/site";

/**
 * /llms-full.txt: o /llms.txt com a bio, os nichos, o preço e as regras de
 * cada criador, como funciona e perguntas frequentes. Lê o D1 a cada pedido (a
 * borda guarda por uma hora); sem banco, sai sem a seção de avatares.
 */
export async function GET(): Promise<Response> {
  await connection();
  const creators = await listPublicCreators("llms_full");
  const body = buildLlmsFullTxt({ site: siteUrl(), creators, feeBps: platformFeeBps() });
  return new Response(body, { headers: LLMS_HEADERS });
}
