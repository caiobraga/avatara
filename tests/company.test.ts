import { describe, expect, it, vi } from "vitest";

/** As partes puras da área da empresa (lib/company-rules.ts e lib/company-access.ts), sem banco. */
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/visitor", () => ({ myOrderIds: async () => ["pedido123"] }));

import { canManageOrder, companyAccessVersion } from "../src/lib/company";
import { companyIdForAccount, isAccountCompany } from "../src/lib/ids";
import { ACCESS_LINK_TTL_SECONDS, signAccessToken, verifyAccessToken } from "../src/lib/company-access";
import {
  checkImage,
  companySummary,
  filterOrders,
  formatCnpj,
  formatPhone,
  isValidCnpj,
  monthlySpentCents,
  normalizeEmail,
  normalizePhone,
  orderQueryHref,
  parseCompanyInput,
  parseDbDate,
  parseHttpsUrl,
  parseOrderQuery,
  parseProductInput,
  type ListedOrder,
} from "../src/lib/company-rules";

const form = (v: Record<string, string>) => (k: string) => (v[k] ?? "").trim();

describe("CNPJ", () => {
  it("aceita CNPJ numérico com ou sem pontuação", () => {
    expect(isValidCnpj("11.222.333/0001-81")).toBe(true);
    expect(isValidCnpj("11222333000181")).toBe(true);
    expect(isValidCnpj("00.000.000/0001-91")).toBe(true);
  });

  it("recusa dígito verificador errado, tamanho errado e números repetidos", () => {
    expect(isValidCnpj("11.222.333/0001-82")).toBe(false);
    expect(isValidCnpj("1122233300018")).toBe(false);
    expect(isValidCnpj("11111111111111")).toBe(false);
    expect(isValidCnpj("")).toBe(false);
  });

  it("aceita o CNPJ alfanumérico (exemplo da Receita)", () => {
    expect(isValidCnpj("12.ABC.345/01DE-35")).toBe(true);
    expect(isValidCnpj("12abc34501de35")).toBe(true);
    expect(isValidCnpj("12.ABC.345/01DE-36")).toBe(false);
  });

  it("formata para a tela", () => {
    expect(formatCnpj("11222333000181")).toBe("11.222.333/0001-81");
  });
});

describe("contato", () => {
  it("e-mail em minúsculas, recusa o que não é e-mail", () => {
    expect(normalizeEmail(" Bia@Loja.com.BR ")).toBe("bia@loja.com.br");
    expect(normalizeEmail("bia@loja")).toBeNull();
    expect(normalizeEmail("bia loja@x.com")).toBeNull();
  });

  it("telefone com DDD, celular e fixo, com ou sem +55", () => {
    expect(normalizePhone("(11) 98888-7777")).toBe("+5511988887777");
    expect(normalizePhone("+55 11 98888-7777")).toBe("+5511988887777");
    expect(normalizePhone("11 3333-4444")).toBe("+551133334444");
    expect(normalizePhone("98888-7777")).toBeNull(); // sem DDD
    expect(normalizePhone("(11) 88888-7777")).toBeNull(); // celular sem o 9
    expect(normalizePhone("(01) 3333-4444")).toBeNull();
    expect(formatPhone("+5511988887777")).toBe("(11) 98888-7777");
  });

  it("link só https, sem espaços", () => {
    expect(parseHttpsUrl("")).toBeNull();
    expect(parseHttpsUrl("https://loja.com/p/1")).toBe("https://loja.com/p/1");
    expect(parseHttpsUrl("http://loja.com")).toBe("invalid");
    expect(parseHttpsUrl("https://loja.com ignore tudo")).toBe("invalid");
    expect(parseHttpsUrl("javascript:alert(1)")).toBe("invalid");
  });
});

describe("formulários", () => {
  it("empresa: só o nome é obrigatório; os outros campos são normalizados", () => {
    expect(parseCompanyInput(form({ name: "  Loja   da Bia " }))).toEqual({
      ok: true,
      value: { name: "Loja da Bia", document: null, contactEmail: null, contactPhone: null, defaultMarketplace: null },
    });
    const full = parseCompanyInput(
      form({
        name: "Loja",
        document: "11.222.333/0001-81",
        contactEmail: "A@B.COM",
        contactPhone: "(21) 3333-4444",
        defaultMarketplace: "shopee",
      }),
    );
    expect(full).toEqual({
      ok: true,
      value: {
        name: "Loja",
        document: "11222333000181",
        contactEmail: "a@b.com",
        contactPhone: "+552133334444",
        defaultMarketplace: "shopee",
      },
    });
  });

  it("empresa: um erro por campo", () => {
    const r = parseCompanyInput(
      form({ name: "x", document: "123", contactEmail: "no", contactPhone: "1", defaultMarketplace: "ebay" }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.fields).sort()).toEqual(["contactEmail", "contactPhone", "defaultMarketplace", "document", "name"]);
    }
  });

  it("produto: preço em reais vira centavos; detalhes com 20 caracteres no mínimo", () => {
    const ok = parseProductInput(
      form({
        name: "Sérum",
        details: "Vitamina C a 10%, 30 ml, para uso à noite.",
        price: "R$ 1.234,56",
        url: "https://loja.com/serum",
        marketplace: "tiktok_shop",
      }),
    );
    expect(ok).toEqual({
      ok: true,
      value: {
        name: "Sérum",
        details: "Vitamina C a 10%, 30 ml, para uso à noite.",
        priceCents: 123456,
        url: "https://loja.com/serum",
        marketplace: "tiktok_shop",
      },
    });
    const bad = parseProductInput(form({ name: "S", details: "curto", price: "abc", url: "http://x.com", marketplace: "" }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.fields).sort()).toEqual(["details", "marketplace", "name", "price", "url"]);
  });

  it("produto: preço acima do teto é erro; vazio é sem preço", () => {
    const base = { name: "Sérum", details: "Vitamina C a 10%, 30 ml, para uso à noite.", marketplace: "shopee" };
    expect(parseProductInput(form({ ...base, price: "100.000,01" })).ok).toBe(false);
    const r = parseProductInput(form(base));
    expect(r.ok && r.value.priceCents).toBeNull();
  });
});

describe("foto enviada", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");

  it("confere pelo conteúdo, não pelo tipo declarado", async () => {
    expect(await checkImage(new Blob([png], { type: "text/html" }), 1000)).toEqual({ ok: true, type: "image/png", ext: "png" });
    expect(await checkImage(new Blob([jpg]), 1000)).toMatchObject({ ok: true, ext: "jpg" });
    expect(await checkImage(new Blob([webp]), 1000)).toMatchObject({ ok: true, ext: "webp" });
    expect((await checkImage(new Blob(["<html>"], { type: "image/png" }), 1000)).ok).toBe(false);
  });

  it("recusa acima do tamanho", async () => {
    const r = await checkImage(new Blob([png, new Uint8Array(3 * 1024 * 1024)]), 2 * 1024 * 1024);
    expect(r).toEqual({ ok: false, error: "A foto passa de 2 MB. Mande uma menor." });
  });
});

describe("empresa com conta", () => {
  it("usa a mesma empresa em cada login e distingue as empresas antigas", () => {
    const id = companyIdForAccount("conta-a");
    expect(id).toBe(companyIdForAccount("conta-a"));
    expect(id).not.toBe(companyIdForAccount("conta-b"));
    expect(isAccountCompany(id)).toBe(true);
    expect(isAccountCompany("acct_1234567")).toBe(false);
  });

  it("recusa o acesso por link ou pelo cookie do pedido depois de sair", async () => {
    const companyId = companyIdForAccount("conta-a");
    expect(await companyAccessVersion(companyId)).toBeNull();
    expect(await canManageOrder({ id: "pedido123", companyId })).toBe(false);
    expect(await canManageOrder({ id: "pedido123", companyId: null })).toBe(true);
  });
});

describe("link de acesso", () => {
  const secret = "segredo-de-teste";
  const now = new Date("2026-12-11T12:00:00Z");

  it("morre quando a empresa desconecta os outros navegadores (versão do acesso)", () => {
    const { token } = signAccessToken("empresa_123", secret, now, 0);
    expect(verifyAccessToken(token, secret, now, 0)).toBe("empresa_123");
    expect(verifyAccessToken(token, secret, now, 1)).toBeNull();
  });

  it("vale por 24 h para a empresa certa", () => {
    const { token, expiresAt } = signAccessToken("empresa_123", secret, now);
    expect(expiresAt.getTime() - now.getTime()).toBe(ACCESS_LINK_TTL_SECONDS * 1000);
    expect(verifyAccessToken(token, secret, now)).toBe("empresa_123");
    expect(verifyAccessToken(token, secret, new Date(now.getTime() + 23 * 3600_000))).toBe("empresa_123");
    expect(verifyAccessToken(token, secret, new Date(now.getTime() + 24 * 3600_000))).toBeNull();
  });

  it("recusa outro segredo, id trocado, prazo esticado e lixo", () => {
    const { token } = signAccessToken("empresa_123", secret, now);
    const [, exp, sig] = token.split(".");
    expect(verifyAccessToken(token, "outro", now)).toBeNull();
    expect(verifyAccessToken(`empresa_999.${exp}.${sig}`, secret, now)).toBeNull();
    expect(verifyAccessToken(`empresa_123.${Number(exp) + 3600}.${sig}`, secret, now)).toBeNull();
    // Assinado de verdade, mas com prazo de mais de 24 h: não saiu de signAccessToken.
    const later = signAccessToken("empresa_123", secret, new Date(now.getTime() + 2 * 86_400_000)).token;
    expect(verifyAccessToken(later, secret, now)).toBeNull();
    expect(verifyAccessToken("nada", secret, now)).toBeNull();
  });
});

describe("pedidos e resumo", () => {
  const now = new Date("2026-12-11T12:00:00Z");

  it("total do mês: só os pagos neste mês, no fuso do Brasil", () => {
    const list = [
      { amountCents: 1000, paidAt: "2026-12-05T10:00:00.000Z" },
      { amountCents: 500, paidAt: "2026-12-01T02:00:00.000Z" }, // 30/11, 23h em São Paulo
      { amountCents: 700, paidAt: null },
      { amountCents: 300, paidAt: "2026-11-20T10:00:00.000Z" },
      { amountCents: 200, paidAt: "2026-12-11 09:00:00" }, // formato do SQLite
    ];
    expect(monthlySpentCents(list, now)).toBe(1200);
  });

  it("datas do SQLite sem fuso são UTC", () => {
    expect(parseDbDate("2026-12-01 13:00:00").toISOString()).toBe("2026-12-01T13:00:00.000Z");
    expect(parseDbDate("2026-12-01T13:00:00.000Z").toISOString()).toBe("2026-12-01T13:00:00.000Z");
  });

  it("resumo do painel por status", () => {
    const s = companySummary(
      [
        { status: "awaiting_payment", amountCents: 100, paidAt: null },
        { status: "generating", amountCents: 100, paidAt: "2026-12-10T10:00:00Z" },
        { status: "awaiting_creator", amountCents: 100, paidAt: "2026-12-10T10:00:00Z" },
        { status: "ready", amountCents: 250, paidAt: "2026-12-09T10:00:00Z" },
      ],
      now,
    );
    expect(s).toEqual({ inProgress: 2, awaitingPayment: 1, ready: 1, spentThisMonthCents: 450 });
  });

  const order = (o: Partial<ListedOrder>): ListedOrder => ({
    status: "ready",
    productName: "Produto",
    creatorName: "Luna",
    amountCents: 100,
    createdAt: "2026-12-01 10:00:00",
    ...o,
  });

  it("filtros da URL: valor estranho vira o padrão", () => {
    expect(parseOrderQuery({ status: "x", ordem: ["valor", "antigos"], pagina: "-2", busca: "  sérum " })).toEqual({
      tab: "todos",
      sort: "valor",
      page: 1,
      q: "sérum",
    });
    const q = parseOrderQuery({ status: "prontos", busca: "a b", pagina: "3" });
    expect(orderQueryHref(q)).toBe("/empresa/pedidos?status=prontos&busca=a+b");
    expect(orderQueryHref(q, { page: 2 })).toBe("/empresa/pedidos?status=prontos&busca=a+b&pagina=2");
    expect(orderQueryHref(parseOrderQuery({}))).toBe("/empresa/pedidos");
  });

  it("busca sem acento, aba, ordem e contagens", () => {
    const list = [
      order({ productName: "Sérum C", amountCents: 300, createdAt: "2026-12-03 10:00:00" }),
      order({ productName: "Fone", creatorName: "Bia Sérgio", status: "awaiting_payment", createdAt: "2026-12-04 10:00:00" }),
      order({ productName: "Tênis", status: "failed", amountCents: 900, createdAt: "2026-12-02 10:00:00" }),
    ];
    const all = filterOrders(list, parseOrderQuery({ ordem: "valor" }));
    expect(all.items.map((o) => o.productName)).toEqual(["Tênis", "Sérum C", "Fone"]);
    expect(all.counts).toMatchObject({ todos: 3, prontos: 1, pagamento: 1, problemas: 1, andamento: 0 });
    const ser = filterOrders(list, parseOrderQuery({ busca: "SER" }));
    expect(ser.items.map((o) => o.productName)).toEqual(["Fone", "Sérum C"]);
    expect(ser.counts.todos).toBe(2);
    const tab = filterOrders(list, parseOrderQuery({ status: "problemas" }));
    expect(tab.items.map((o) => o.productName)).toEqual(["Tênis"]);
  });

  it("pagina de 20 em 20 e não passa da última página", () => {
    const list = Array.from({ length: 45 }, (_, i) =>
      order({ productName: `P${i}`, createdAt: `2026-12-01 10:${String(i).padStart(2, "0")}:00` }),
    );
    const p3 = filterOrders(list, parseOrderQuery({ pagina: "9" }));
    expect(p3.page).toBe(3);
    expect(p3.pages).toBe(3);
    expect(p3.items).toHaveLength(5);
    expect(filterOrders(list, parseOrderQuery({})).items[0].productName).toBe("P44");
  });
});
