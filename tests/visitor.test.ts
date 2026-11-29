import { beforeEach, describe, expect, it, vi } from "vitest";

/** Cookies falsos: um Map no lugar do cookies() do Next. */
const jar = vi.hoisted(() => new Map<string, string>());

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => {
      jar.set(name, value);
    },
  }),
  headers: async () => new Headers(),
}));
// visitor.ts importa guard.ts, que importa o banco: nenhum dos dois é usado aqui.
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("fora do Workers");
  },
}));

import { myOrderIds, rememberOrder } from "../src/lib/visitor";

describe("meus pedidos (cookie assinado)", () => {
  beforeEach(() => jar.clear());

  it("um id sem token não vale: saber o id não basta", async () => {
    jar.set("avatara_pedidos", "pedido123");
    await expect(myOrderIds()).resolves.toEqual([]);
  });

  it("um token forjado não vale", async () => {
    jar.set("avatara_pedidos", `pedido123.${"A".repeat(43)}`);
    await expect(myOrderIds()).resolves.toEqual([]);
  });

  it("depois de rememberOrder, o pedido é deste navegador", async () => {
    await rememberOrder("pedido123");
    await expect(myOrderIds()).resolves.toEqual(["pedido123"]);
  });
});
