import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

/**
 * Banco libSQL. Na Vercel, a integração do Turso injeta TURSO_DATABASE_URL e
 * TURSO_AUTH_TOKEN. Local: arquivo SQLite. Na Vercel sem banco configurado o
 * app falha cedo, com uma mensagem clara, em vez de tentar gravar no disco.
 */
export function databaseUrl(): string {
  const url =
    process.env.TURSO_DATABASE_URL ||
    process.env.DATABASE_URL ||
    (process.env.VERCEL ? undefined : "file:local.db");
  if (!url) throw new Error("TURSO_DATABASE_URL não está configurada.");
  return url;
}

const client = createClient({
  url: databaseUrl(),
  authToken: process.env.TURSO_AUTH_TOKEN || process.env.DATABASE_AUTH_TOKEN || undefined,
});

export const db = drizzle(client, { schema });
export { schema };
