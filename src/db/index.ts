import { getCloudflareContext } from "@opennextjs/cloudflare";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import * as schema from "./schema";

/**
 * Banco: Cloudflare D1 (SQLite). No Workers, bindings não podem ser
 * compartilhados entre requisições, então o cliente é ligado ao binding da
 * requisição atual (um novo binding gera um novo cliente).
 * Local (`next dev`): D1 em .wrangler/state, via initOpenNextCloudflareForDev.
 */
export type DB = DrizzleD1Database<typeof schema>;

/** Um cliente por binding D1. Funciona também em Route Handlers e Server Actions, onde o `cache` do React não memoriza. */
const clients = new WeakMap<object, DB>();

function getDb(): DB {
  const d1 = getCloudflareContext().env.DB;
  let client = clients.get(d1);
  if (!client) {
    client = drizzle(d1, { schema });
    clients.set(d1, client);
  }
  return client;
}

/** Resolve o binding da requisição atual a cada uso. Nunca use no escopo do módulo. */
export const db: DB = new Proxy({} as DB, {
  get(_target, prop) {
    const real = getDb();
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
});
