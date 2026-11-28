import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

// Aplica as migrações versionadas em drizzle/. Roda em todo build (idempotente).
const url = process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL || "file:local.db";
if (process.env.VERCEL && url.startsWith("file:")) {
  console.error("Na Vercel, configure o banco Turso (TURSO_DATABASE_URL e TURSO_AUTH_TOKEN).");
  process.exit(1);
}
const client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN || process.env.DATABASE_AUTH_TOKEN || undefined });

migrate(drizzle(client), { migrationsFolder: "./drizzle" })
  .then(() => {
    console.log("Migrações aplicadas.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Falha nas migrações:", err);
    process.exit(1);
  });
