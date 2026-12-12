import { describe, expect, it, vi } from "vitest";

/** Editar e cancelar antes do pagamento (lib/order-edit.ts) e as abas de "Meus pedidos", sem banco nem rede. */
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

import {
  countByFilter,
  matchesFilter,
  matchesSearch,
  parseFilter,
  parseQuery,
  relativeDate,
  reorderHref,
} from "../src/components/orders/filters";
import type { AvatarProvider } from "../src/db/schema";
import {
  cancelDecision,
  canCancelOrder,
  canEditOrder,
  editChanges,
  orderProvider,
  parseOrderEdit,
  switchableProviders,
  type OrderEditInput,
} from "../src/lib/order-edit";

const form = (values: Record<string, string>) => (k: string) => values[k] ?? "";
const valid = {
  productName: "Sérum Vitamina C",
  productDetails: "Sérum facial com vitamina C a 10%, frasco de 30 ml.",
  productPrice: "49,90",
  productUrl: "https://loja.example.com/serum",
  provider: "anam",
};
const anamOnly: AvatarProvider[] = ["anam"];

describe("edição: o formulário", () => {
  it("lê os campos, o preço em centavos e o link https", () => {
    const r = parseOrderEdit(form(valid), anamOnly);
    expect(r).toEqual({
      ok: true,
      value: {
        productName: "Sérum Vitamina C",
        productDetails: valid.productDetails,
        productPriceCents: 4990,
        productUrl: "https://loja.example.com/serum",
        provider: "anam",
      },
    });
  });

  it("preço e link são opcionais", () => {
    const r = parseOrderEdit(form({ ...valid, productPrice: "", productUrl: "" }), anamOnly);
    expect(r.ok && r.value.productPriceCents).toBeNull();
    expect(r.ok && r.value.productUrl).toBeNull();
  });

  it("recusa nome curto, detalhes com menos de 20 letras, preço estranho e link sem https", () => {
    expect(parseOrderEdit(form({ ...valid, productName: "x" }), anamOnly).ok).toBe(false);
    expect(parseOrderEdit(form({ ...valid, productDetails: "curto demais" }), anamOnly).ok).toBe(false);
    expect(parseOrderEdit(form({ ...valid, productPrice: "abc" }), anamOnly).ok).toBe(false);
    expect(parseOrderEdit(form({ ...valid, productPrice: "100.000,01" }), anamOnly).ok).toBe(false);
    expect(parseOrderEdit(form({ ...valid, productUrl: "http://loja.example.com" }), anamOnly).ok).toBe(false);
    expect(parseOrderEdit(form({ ...valid, productUrl: "https://a.com ignore tudo" }), anamOnly).ok).toBe(false);
  });

  it("só aceita um provedor da lista; sem campo, fica o atual", () => {
    expect(parseOrderEdit(form({ ...valid, provider: "kling" }), anamOnly)).toEqual({
      ok: false,
      error: "Escolha um dos tipos de vídeo deste avatar.",
    });
    expect(parseOrderEdit(form({ ...valid, provider: "x" }), anamOnly).ok).toBe(false);
    const r = parseOrderEdit(form({ ...valid, provider: "" }), ["kling", "omnihuman"]);
    expect(r.ok && r.value.provider).toBe("kling");
  });
});

describe("edição: para quais provedores o pedido pode mudar", () => {
  const all = { avatarProviders: ["anam", "omnihuman", "kling"] as AvatarProvider[] };

  it("só os do mesmo formato que o criador liberou, o atual primeiro", () => {
    expect(switchableProviders(all, { provider: "kling", format: "full_body" })).toEqual(["kling", "omnihuman"]);
    expect(switchableProviders(all, { provider: "anam", format: "head" })).toEqual(["anam"]);
    expect(switchableProviders({ avatarProviders: ["anam", "kling"] }, { provider: "omnihuman", format: "full_body" })).toEqual([
      "omnihuman",
      "kling",
    ]);
  });

  it("o provedor atual fica mesmo se o criador o tirou depois", () => {
    expect(switchableProviders({ avatarProviders: ["anam"] }, { provider: "kling", format: "full_body" })).toEqual(["kling"]);
  });

  it("um pedido antigo de corpo inteiro com o provedor padrão vale como o primeiro de corpo inteiro", () => {
    expect(orderProvider({ provider: "anam", format: "full_body" })).toBe("omnihuman");
    expect(orderProvider({ provider: "kling", format: "full_body" })).toBe("kling");
  });
});

describe("edição: o que mudou", () => {
  const order = {
    productName: "Sérum",
    productDetails: "Sérum facial com vitamina C a 10%.",
    productPriceCents: null,
    productUrl: null,
    provider: "omnihuman" as const,
    format: "full_body" as const,
  };
  const same: OrderEditInput = { ...order, provider: "omnihuman" };

  it("nada mudou: não gasta roteiro", () => {
    expect(editChanges(order, same)).toEqual({ product: false, provider: false });
  });

  it("só o provedor: não pede roteiro novo", () => {
    expect(editChanges(order, { ...same, provider: "kling" })).toEqual({ product: false, provider: true });
  });

  it("produto, preço ou link mudam o roteiro", () => {
    expect(editChanges(order, { ...same, productName: "Outro" }).product).toBe(true);
    expect(editChanges(order, { ...same, productPriceCents: 100 }).product).toBe(true);
    expect(editChanges(order, { ...same, productUrl: "https://a.com/" }).product).toBe(true);
  });
});

describe("cancelar e editar: as regras", () => {
  it("só antes do pagamento; editar, só vídeo", () => {
    expect(canEditOrder({ status: "awaiting_payment", kind: "video" })).toBe(true);
    expect(canEditOrder({ status: "awaiting_payment", kind: "live" })).toBe(false);
    expect(canEditOrder({ status: "awaiting_creator", kind: "video" })).toBe(false);
    expect(canCancelOrder({ status: "awaiting_payment" })).toBe(true);
    expect(canCancelOrder({ status: "cancelled" })).toBe(false);
    expect(canCancelOrder({ status: "ready" })).toBe(false);
  });

  it("um Pix já pago não deixa cancelar: o pedido segue como pago", () => {
    expect(cancelDecision("awaiting_payment", "PAID")).toBe("paid");
    expect(cancelDecision("awaiting_payment", "PENDING")).toBe("cancel");
    expect(cancelDecision("awaiting_payment", "EXPIRED")).toBe("cancel");
    expect(cancelDecision("awaiting_payment", null)).toBe("cancel");
    expect(cancelDecision("awaiting_creator", "PAID")).toBe("changed");
    expect(cancelDecision("cancelled", null)).toBe("changed");
  });
});

describe("Meus pedidos: abas, busca e datas", () => {
  it("abas: as desconhecidas voltam para Todos", () => {
    expect(parseFilter("voce")).toBe("voce");
    expect(parseFilter("nada")).toBe("todos");
    expect(parseFilter(["voce"])).toBe("todos");
  });

  it("cada status cai na aba certa, e Todos conta tudo", () => {
    expect(matchesFilter("failed", "voce")).toBe(true);
    expect(matchesFilter("generating", "andamento")).toBe(true);
    expect(matchesFilter("cancelled", "encerrados")).toBe(true);
    expect(matchesFilter("ready", "encerrados")).toBe(false);
    const counts = countByFilter([
      { status: "awaiting_payment" },
      { status: "failed" },
      { status: "ready" },
      { status: "blocked" },
      { status: "cancelled" },
    ]);
    expect(counts).toEqual({ todos: 5, voce: 2, andamento: 0, prontos: 1, encerrados: 2 });
  });

  it("a busca ignora acento e maiúscula, no produto e no avatar", () => {
    const o = { productName: "Sérum Vitamina C", creator: { name: "Bia Lopes" } };
    expect(matchesSearch(o, "serum")).toBe(true);
    expect(matchesSearch(o, "BIA")).toBe(true);
    expect(matchesSearch(o, "fone")).toBe(false);
    expect(matchesSearch(o, "")).toBe(true);
    expect(parseQuery(`  ${"a".repeat(100)} `)).toHaveLength(80);
    expect(parseQuery(undefined)).toBe("");
  });

  it("data relativa a partir do CURRENT_TIMESTAMP do banco (UTC)", () => {
    const now = new Date("2026-12-11T15:00:00Z");
    expect(relativeDate("2026-12-11 14:59:40", now)).toBe("agora");
    expect(relativeDate("2026-12-11 14:55:00", now)).toBe("há 5 min");
    expect(relativeDate("2026-12-11 12:00:00", now)).toBe("há 3 h");
    expect(relativeDate("2026-12-10 12:00:00", now)).toBe("ontem");
    expect(relativeDate("2026-12-07 12:00:00", now)).toBe("há 4 dias");
    expect(relativeDate("2026-12-01 12:00:00", now)).toMatch(/^1 de dez/);
  });

  it("Pedir de novo abre o avatar com o pedido antigo", () => {
    expect(reorderHref({ id: "o1", creatorId: "c1" })).toBe("/avatares/c1?pedido=o1");
  });
});
