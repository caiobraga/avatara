import { defineConfig } from "drizzle-kit";

// Só para gerar migrações (drizzle/). Quem aplica é o wrangler:
// pnpm db:migrate:local / pnpm db:migrate:remote.
const token = process.env.CLOUDFLARE_D1_TOKEN;

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  ...(token && {
    driver: "d1-http" as const,
    dbCredentials: {
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
      databaseId: process.env.CLOUDFLARE_DATABASE_ID ?? "",
      token,
    },
  }),
});
