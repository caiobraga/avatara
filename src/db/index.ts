import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { cache } from "react";
import * as schema from "./schema";

/**
 * Banco: Cloudflare D1 (SQLite). No Workers, bindings não podem ser
 * compartilhados entre requisições, então o cliente é criado por requisição.
 * Local (`next dev`): D1 em .wrangler/state, via initOpenNextCloudflareForDev.
 */
export type DB = DrizzleD1Database<typeof schema>;

/** Um cliente por requisição (o cache do React memoriza dentro de uma renderização). */
export const getDb = cache((): DB => drizzle(getCloudflareContext().env.DB, { schema }));

/**
 * Substitui o antigo `db`: resolve o binding da requisição atual a cada uso.
 * Nunca use no escopo do módulo.
 */
export const db: DB = new Proxy({} as DB, {
  get(_target, prop) {
    const real = getDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export { schema };
