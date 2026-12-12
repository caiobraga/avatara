import { sql } from "drizzle-orm";
import { connection } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { db } from "@/db";
import { claudeConfigured } from "@/lib/claude";
import journal from "../../../../drizzle/meta/_journal.json";
import { tiktokShopConfigured } from "@/lib/tiktok-shop";
import { mercadoLivreConfigured } from "@/lib/mercado-livre";

/** A última migração que este build conhece (o wrangler grava o nome do arquivo em d1_migrations). */
const LAST_MIGRATION = journal.entries.at(-1)?.tag ?? "";

/** Saúde do app: banco acessível e quais integrações estão configuradas (sem expor valores). */
export async function GET() {
  await connection(); // sempre na hora da requisição, nunca no build
  let database = "ok";
  try {
    // Banco no ar e com as migrações deste build aplicadas (sem tabela, a consulta falha).
    const last = await db.get<{ name: string } | undefined>(
      sql`select name from d1_migrations order by id desc limit 1`,
    );
    if (LAST_MIGRATION && !last?.name.startsWith(LAST_MIGRATION)) database = "migração pendente";
  } catch {
    database = "erro";
  }
  const has = (k: string) => Boolean(process.env[k]);
  const body = {
    database,
    integrations: {
      anthropic: claudeConfigured(),
      abacatepay: has("ABACATEPAY_API_KEY"),
      abacatepayWebhook: has("ABACATEPAY_WEBHOOK_SECRET"),
      anam: has("ANAM_API_KEY"),
      fal: has("FAL_KEY"),
      // O R2 guarda os retratos e os vídeos gravados pelo avatar.
      media: has("MEDIA_PUBLIC_URL"),
      // Sem IP_HASH_SALT, o sal do IP é público e os cookies e links sem senha não funcionam (README).
      ipHashSalt: has("IP_HASH_SALT"),
      // O app do TikTok Shop Partner Center (as três variáveis), para levar os produtos à live.
      tiktokShop: tiktokShopConfigured(),
      // O app do DevCenter do Mercado Livre (ML_CLIENT_ID e ML_CLIENT_SECRET), também para a live.
      mercadoLivre: mercadoLivreConfigured(),
    },
    country: getCloudflareContext().cf?.country ?? null,
  };
  return Response.json(body, { status: database === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
