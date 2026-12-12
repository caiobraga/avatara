import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rota do vídeo renderizado (/api/orders/[id]/render): só quem fez o pedido ou
 * quem cadastrou o avatar baixa o MP4 sem selo e reserva o envio do vídeo final.
 */
const mocks = vi.hoisted(() => ({
  myOrderIds: vi.fn(),
  canManageCreator: vi.fn(),
  getOrder: vi.fn(),
  claimFinish: vi.fn(),
  streamBlob: vi.fn(),
}));
vi.mock("@/lib/company", () => ({
  canManageOrder: async (o: { id: string }) => (await mocks.myOrderIds()).includes(o.id),
}));
vi.mock("@/app/criador/access", () => ({ canManageCreator: mocks.canManageCreator }));
vi.mock("@/lib/market", () => ({ getOrder: mocks.getOrder }));
vi.mock("@/lib/media", () => ({ streamBlob: mocks.streamBlob }));
vi.mock("@/lib/recording", async (orig) => ({
  ...(await orig<typeof import("../src/lib/recording")>()),
  claimFinish: mocks.claimFinish,
}));
vi.mock("@/lib/guard", () => ({
  callerKey: async () => "ip",
  withinBurstLimit: async () => true,
  rejectCrossSite: () => null,
}));

import { GET, POST } from "../src/app/api/orders/[id]/render/route";

const ctx = { params: Promise.resolve({ id: "p1" }) } as RouteContext<"/api/orders/[id]/render">;
const url = "https://avatara.test/api/orders/p1/render";

beforeEach(() => {
  mocks.myOrderIds.mockResolvedValue([]);
  mocks.canManageCreator.mockResolvedValue(false);
  mocks.getOrder.mockResolvedValue({ id: "p1", status: "generating", renderSourceKey: "k", creator: { id: "c1", demo: false } });
  mocks.claimFinish.mockResolvedValue({ recordingToken: "r" });
  mocks.streamBlob.mockResolvedValue({ body: "mp4", size: 3 });
});
afterEach(() => vi.clearAllMocks());

describe("POST /api/orders/[id]/render", () => {
  it("quem fez o pedido reserva o envio", async () => {
    mocks.myOrderIds.mockResolvedValue(["p1"]);
    expect((await POST(new Request(url, { method: "POST" }), ctx)).status).toBe(200);
    expect(mocks.claimFinish).toHaveBeenCalledWith("p1");
  });

  it("o criador do avatar (não demo) reserva o envio", async () => {
    mocks.canManageCreator.mockResolvedValue(true);
    expect((await POST(new Request(url, { method: "POST" }), ctx)).status).toBe(200);
  });

  it("quem só sabe o id do pedido não recebe o token", async () => {
    const res = await POST(new Request(url, { method: "POST" }), ctx);
    expect(res.status).toBe(403);
    expect(mocks.claimFinish).not.toHaveBeenCalled();
  });

  it("num avatar de demonstração, o criador sozinho não basta", async () => {
    mocks.getOrder.mockResolvedValue({ id: "p1", status: "generating", renderSourceKey: "k", creator: { id: "c1", demo: true } });
    mocks.canManageCreator.mockResolvedValue(true);
    expect((await POST(new Request(url, { method: "POST" }), ctx)).status).toBe(403);
  });
});

describe("GET /api/orders/[id]/render", () => {
  it("quem fez o pedido baixa o MP4", async () => {
    mocks.myOrderIds.mockResolvedValue(["p1"]);
    const res = await GET(new Request(url), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("video/mp4");
  });

  it("quem só sabe o id do pedido recebe 404", async () => {
    expect((await GET(new Request(url), ctx)).status).toBe(404);
    expect(mocks.streamBlob).not.toHaveBeenCalled();
  });
});
