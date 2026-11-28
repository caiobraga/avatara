import { defineConfig } from "drizzle-kit";

// Só para gerar migrações (drizzle/). Quem aplica é o wrangler:
// pnpm db:migrate:local / pnpm db:migrate:remote.
// Sem driver d1-http de propósito: nada de `drizzle-kit push` no D1 remoto
// por fora da tabela d1_migrations.
export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
});
