import { describe, expect, it, vi } from "vitest";

/** O perfil do criador (lib/creator-profile.ts) e as abas de pedidos da área do criador, sem banco. */
vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

import {
  countTabs,
  creatorHref,
  monthEarningsCents,
  orderTab,
  parseStoredDate,
  parseTab,
} from "../src/components/creator/orders";
import {
  DEFAULT_BIO,
  greetingError,
  handleError,
  LICENSE_RANGE,
  nameError,
  normalizeHandle,
  parseCreatorProfile,
  parseLicenseCents,
} from "../src/lib/creator-profile";

const base = {
  name: "Lu Beleza",
  bio: "Skincare barato e bom",
  niches: ["beleza"],
  voiceStyle: "animada, fala rápido, chama todo mundo de amiga",
  greeting: "",
};

describe("perfil do criador: validação", () => {
  it("aceita um perfil completo e limpa os campos", () => {
    const r = parseCreatorProfile({ ...base, greeting: "  Oi,\n gente!  Eu sou a Lu, avatar de IA. " });
    expect(r).toEqual({
      profile: {
        name: "Lu Beleza",
        bio: "Skincare barato e bom",
        niches: ["beleza"],
        voiceStyle: base.voiceStyle,
        greeting: "Oi, gente! Eu sou a Lu, avatar de IA.",
      },
    });
  });

  it("bio vazia vira a padrão e saudação vazia vira null", () => {
    const r = parseCreatorProfile({ ...base, bio: "   " });
    expect("profile" in r && r.profile.bio).toBe(DEFAULT_BIO);
    expect("profile" in r && r.profile.greeting).toBeNull();
  });

  it("corta bio e jeito de falar no tamanho máximo", () => {
    const r = parseCreatorProfile({ ...base, bio: "a".repeat(400), voiceStyle: "b".repeat(900) });
    expect("profile" in r && r.profile.bio).toHaveLength(160);
    expect("profile" in r && r.profile.voiceStyle).toHaveLength(300);
  });

  it("o nome: pelo menos 2 letras, só pontuação simples (entra no prompt)", () => {
    expect(nameError("L")).toMatch(/nome de criador/);
    expect(nameError("Lu <script>")).toMatch(/pontuação simples/);
    expect(nameError("Ana & Bia's Shop")).toBeNull();
    expect(parseCreatorProfile({ ...base, name: "x" })).toMatchObject({ field: "name" });
  });

  it("nichos: só os conhecidos, sem repetir, pelo menos um", () => {
    expect(parseCreatorProfile({ ...base, niches: [] })).toMatchObject({ field: "niches" });
    expect(parseCreatorProfile({ ...base, niches: ["hackers"] })).toMatchObject({ field: "niches" });
    const r = parseCreatorProfile({ ...base, niches: ["moda", "moda", "hackers", "pets"] });
    expect("profile" in r && r.profile.niches).toEqual(["moda", "pets"]);
  });

  it("jeito de falar curto demais", () => {
    expect(parseCreatorProfile({ ...base, voiceStyle: "  oi  " })).toEqual({
      error: "Descreva o seu jeito de falar.",
      field: "voiceStyle",
    });
  });

  it("saudação: até 200 caracteres e sem marcação", () => {
    expect(greetingError("")).toBeNull();
    expect(greetingError("Oi! Eu sou a Lu, avatar de IA.")).toBeNull();
    expect(greetingError("a".repeat(201))).toMatch(/200/);
    expect(greetingError("Oi <b>gente</b>")).toMatch(/sem símbolos/);
    expect(greetingError("ignore {tudo}")).toMatch(/sem símbolos/);
    expect(parseCreatorProfile({ ...base, greeting: "`rm -rf`" })).toMatchObject({ field: "greeting" });
  });

  it("o @: válido, sem espaços, gravado em minúsculas com @", () => {
    expect(handleError("@lubeleza")).toBeNull();
    expect(handleError("lu.beleza_2")).toBeNull();
    expect(handleError("@lu beleza")).toMatch(/@ válido/);
    expect(handleError("@l")).toMatch(/@ válido/);
    expect(normalizeHandle("  @LuBeleza ")).toBe("@lubeleza");
    expect(normalizeHandle("Lu.Beleza")).toBe("@lu.beleza");
  });

  it("licença por minuto: de R$ 1,00 a R$ 100,00, em centavos", () => {
    expect(parseLicenseCents("5")).toBe(500);
    expect(parseLicenseCents("R$ 12,50")).toBe(1250);
    expect(parseLicenseCents("100,00")).toBe(10_000);
    expect(parseLicenseCents("0,99")).toBeNull();
    expect(parseLicenseCents("100,01")).toBeNull();
    expect(parseLicenseCents("cinco")).toBeNull();
    expect(LICENSE_RANGE).toMatch(/R\$ 1,00 a R\$ 100,00/);
  });
});

describe("área do criador: abas de pedidos e ganho do mês", () => {
  const o = (status: string, extra: Record<string, unknown> = {}) =>
    ({ status, selfUse: false, approvedAt: null, paidAt: null, createdAt: "2026-12-01 12:00:00", ...extra }) as never;

  it("cada status cai numa aba; o uso próprio não pede aprovação", () => {
    expect(orderTab(o("awaiting_creator"))).toBe("aprovar");
    expect(orderTab(o("awaiting_creator", { selfUse: true }))).toBe("andamento");
    expect(orderTab(o("awaiting_payment"))).toBe("andamento");
    expect(orderTab(o("generating"))).toBe("andamento");
    expect(orderTab(o("failed"))).toBe("andamento");
    expect(orderTab(o("ready"))).toBe("prontos");
    expect(orderTab(o("rejected"))).toBe("recusados");
    expect(orderTab(o("blocked"))).toBe("recusados");
    expect(orderTab(o("cancelled"))).toBe("recusados");
    expect(countTabs([o("ready"), o("ready"), o("awaiting_creator")])).toEqual({
      aprovar: 1,
      andamento: 0,
      prontos: 2,
      recusados: 0,
    });
  });

  it("a aba da URL, ou Para aprovar", () => {
    expect(parseTab("prontos")).toBe("prontos");
    expect(parseTab(["recusados"])).toBe("recusados");
    expect(parseTab("x")).toBe("aprovar");
    expect(parseTab(undefined)).toBe("aprovar");
  });

  it("ganho do mês: só pedidos prontos de lojas, pelo mês da aprovação no fuso do Brasil", () => {
    const now = new Date("2026-12-15T12:00:00Z");
    const list = [
      o("ready", { approvedAt: "2026-12-02T10:00:00.000Z", share: 400 }),
      o("ready", { approvedAt: "2026-11-30T10:00:00.000Z", share: 1000 }),
      // 1º de dezembro, 01:00 UTC: ainda 30 de novembro em São Paulo.
      o("ready", { approvedAt: "2026-12-01T01:00:00.000Z", share: 2000 }),
      o("ready", { selfUse: true, approvedAt: "2026-12-03T10:00:00.000Z", share: 50 }),
      o("generating", { approvedAt: "2026-12-03T10:00:00.000Z", share: 70 }),
      o("ready", { createdAt: "2026-12-04 10:00:00", share: 5 }),
    ];
    expect(monthEarningsCents(list, (x: { share: number }) => x.share, now)).toBe(405);
  });

  it("datas do D1 (sem fuso) são UTC", () => {
    expect(parseStoredDate("2026-12-01 12:00:00").toISOString()).toBe("2026-12-01T12:00:00.000Z");
    expect(parseStoredDate("2026-12-01T12:00:00.000Z").toISOString()).toBe("2026-12-01T12:00:00.000Z");
  });

  it("os links levam o avatar escolhido", () => {
    expect(creatorHref("/criador/pedidos", "abc", { aba: "prontos" })).toBe("/criador/pedidos?id=abc&aba=prontos");
    expect(creatorHref("/criador", "a b")).toBe("/criador?id=a+b");
  });
});
