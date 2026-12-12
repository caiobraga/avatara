import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rota da gravação (/api/orders/[id]/recording): só quem fez o pedido ou quem
 * cadastrou o avatar abre a sessão da Anam, e o envio do vídeo precisa dizer o
 * tamanho antes de o corpo ser lido.
 */
const mocks = vi.hoisted(() => ({
  myOrderIds: vi.fn(),
  companyOwns: vi.fn(),
  canManageCreator: vi.fn(),
  getOrder: vi.fn(),
  startRecording: vi.fn(),
  saveRecording: vi.fn(),
}));
// canManageOrder: o pedido foi feito neste navegador, ou é da empresa deste navegador.
vi.mock("@/lib/company", () => ({
  canManageOrder: async (o: { id: string }) => (await mocks.myOrderIds()).includes(o.id) || (await mocks.companyOwns()),
}));
vi.mock("@/app/criador/access", () => ({ canManageCreator: mocks.canManageCreator }));
vi.mock("@/lib/market", () => ({ getOrder: mocks.getOrder }));
vi.mock("@/lib/recording", async (orig) => ({
  ...(await orig<typeof import("../src/lib/recording")>()),
  startRecording: mocks.startRecording,
  saveRecording: mocks.saveRecording,
}));
vi.mock("@/lib/guard", () => ({
  callerKey: async () => "ip",
  withinBurstLimit: async () => true,
  rejectCrossSite: () => null,
}));

import { POST, PUT } from "../src/app/api/orders/[id]/recording/route";

const ctx = { params: Promise.resolve({ id: "p1" }) } as RouteContext<"/api/orders/[id]/recording">;

function start() {
  return new Request("https://avatara.test/api/orders/p1/recording", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

function order(demo: boolean) {
  return { id: "p1", creator: { id: "c1", demo } };
}

beforeEach(() => {
  mocks.myOrderIds.mockResolvedValue([]);
  mocks.companyOwns.mockResolvedValue(false);
  mocks.canManageCreator.mockResolvedValue(false);
  mocks.getOrder.mockResolvedValue(order(false));
  mocks.startRecording.mockResolvedValue({ sessionToken: "s", recordingToken: "r", script: "Oi" });
  mocks.saveRecording.mockResolvedValue(undefined);
});
afterEach(() => vi.clearAllMocks());

describe("POST /api/orders/[id]/recording", () => {
  it("quem fez o pedido neste navegador grava", async () => {
    mocks.myOrderIds.mockResolvedValue(["p1"]);
    const res = await POST(start(), ctx);
    expect(res.status).toBe(200);
    expect(mocks.startRecording).toHaveBeenCalledWith("p1");
  });

  it("a empresa dona do pedido grava de outro navegador dela", async () => {
    mocks.companyOwns.mockResolvedValue(true);
    expect((await POST(start(), ctx)).status).toBe(200);
  });

  it("o criador do avatar (não demo) grava, inclusive no uso próprio", async () => {
    mocks.canManageCreator.mockResolvedValue(true);
    expect((await POST(start(), ctx)).status).toBe(200);
  });

  it("quem só sabe o id do pedido não recebe a sessão nem o token", async () => {
    const res = await POST(start(), ctx);
    expect(res.status).toBe(403);
    expect(mocks.startRecording).not.toHaveBeenCalled();
  });

  it("num avatar de demonstração, abrir o painel não basta: só quem fez o pedido", async () => {
    mocks.getOrder.mockResolvedValue(order(true));
    mocks.canManageCreator.mockResolvedValue(true);
    expect((await POST(start(), ctx)).status).toBe(403);
    expect(mocks.startRecording).not.toHaveBeenCalled();

    mocks.myOrderIds.mockResolvedValue(["p1"]);
    expect((await POST(start(), ctx)).status).toBe(200);
  });

  it("pedido que não existe dá 403 sem abrir nada", async () => {
    mocks.getOrder.mockResolvedValue(null);
    expect((await POST(start(), ctx)).status).toBe(403);
    expect(mocks.startRecording).not.toHaveBeenCalled();
  });
});

describe("PUT /api/orders/[id]/recording", () => {
  function upload(headers: Record<string, string>) {
    const form = new FormData();
    form.append("video", new Blob(["x"], { type: "video/webm" }), "v.webm");
    return new Request("https://avatara.test/api/orders/p1/recording", {
      method: "PUT",
      headers: { "x-recording-token": "tok", ...headers },
      body: form,
    });
  }

  it("sem Content-Length, recusa com 411 antes de ler o corpo", async () => {
    const res = await PUT(upload({}), ctx);
    expect(res.status).toBe(411);
    expect(mocks.saveRecording).not.toHaveBeenCalled();
  });

  it("Content-Length que não é número dá 411", async () => {
    expect((await PUT(upload({ "content-length": "abc" }), ctx)).status).toBe(411);
  });

  it("Content-Length grande demais dá 413", async () => {
    expect((await PUT(upload({ "content-length": String(200 * 1024 * 1024) }), ctx)).status).toBe(413);
    expect(mocks.saveRecording).not.toHaveBeenCalled();
  });
});
