import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { db } from "@/db";

/** Saúde do app: banco acessível e quais integrações estão configuradas (sem expor valores). */
export async function GET() {
  await connection(); // sempre na hora da requisição, nunca no build
  let database = "ok";
  try {
    await db.run(sql`select 1`);
  } catch {
    database = "erro";
  }
  const has = (k: string) => Boolean(process.env[k]);
  const body = {
    database,
    integrations: {
      anthropic: has("ANTHROPIC_API_KEY") || has("ANTHROPIC_AUTH_TOKEN"),
      heygen: has("HEYGEN_API_KEY"),
      abacatepay: has("ABACATEPAY_API_KEY"),
      abacatepayWebhook: has("ABACATEPAY_WEBHOOK_SECRET"),
      anam: has("ANAM_API_KEY"),
      media: has("MEDIA_PUBLIC_URL"),
    },
    country: getCloudflareContext().cf?.country ?? null,
  };
  return Response.json(body, { status: database === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
