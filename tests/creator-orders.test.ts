import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * creatorOrders (app/criador/data.ts): o painel de um avatar de demonstração é
 * aberto a todos, então mostra só os pedidos de quem olha. Num avatar real, o
 * dono vê todos.
 */
const mocks = vi.hoisted(() => ({
  listOrders: vi.fn(),
  canManageOrder: vi.fn(),
}));
vi.mock("@/lib/market", () => ({ listOrders: mocks.listOrders, listAllCreators: vi.fn() }));
vi.mock("@/lib/company", () => ({ canManageOrder: mocks.canManageOrder }));
vi.mock("@/app/criador/access", () => ({ canManageCreator: vi.fn() }));
vi.mock("@/db", () => ({ db: {} }));

import { creatorOrders } from "../src/app/criador/data";

const orders = [
  { id: "meu", companyId: null },
  { id: "de-outro", companyId: null },
];

afterEach(() => vi.clearAllMocks());

describe("creatorOrders", () => {
  it("num demo, só os pedidos deste navegador ou da empresa dele", async () => {
    mocks.listOrders.mockResolvedValue(orders);
    mocks.canManageOrder.mockImplementation(async (o: { id: string }) => o.id === "meu");
    const out = await creatorOrders({ id: "demo-x", demo: true });
    expect(out.map((o) => o.id)).toEqual(["meu"]);
  });

  it("num avatar real, todos os pedidos (quem chama já conferiu o dono)", async () => {
    mocks.listOrders.mockResolvedValue(orders);
    const out = await creatorOrders({ id: "c1", demo: false });
    expect(out.map((o) => o.id)).toEqual(["meu", "de-outro"]);
    expect(mocks.canManageOrder).not.toHaveBeenCalled();
  });
});
