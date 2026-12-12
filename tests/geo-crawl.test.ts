import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveRouteData } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import { inlineText, llmsTxt, NAMED_CRAWLERS, PRIVATE_PATHS, robotsFile, sitemapEntries } from "@/lib/crawl";
import { SITE_SUMMARY, siteFaqs } from "@/lib/geo";

/**
 * robots.txt, sitemap.xml e /llms.txt (GEO). As regras e o texto são testados
 * sem banco; as rotas, com o listCreators falso (e o connection() do Next sem
 * efeito), para conferir que uma falha do D1 só tira a lista de avatares.
 */
const listCreators = vi.hoisted(() => vi.fn());
vi.mock("@/lib/market", () => ({ listCreators }));
vi.mock("next/server", () => ({ connection: async () => {} }));

const BASE = "https://avatara.test";
const url = (path: string) => new URL(path, BASE).toString();

const DEMO = { id: "lu", name: "Lu Beleza", handle: "@lubeleza", bio: "Dicas de beleza.", demo: true };
const REAL = { id: "a/b c", name: "Ana Real", handle: "@anareal", bio: "Moda e casa.", demo: false };

/** Um grupo do robots.txt já renderizado pelo Next, como o robô lê. */
function groups(text: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const block of text.trim().split("\n\n")) {
    const lines = block.split("\n");
    const agents = lines.filter((l) => l.startsWith("User-Agent: ")).map((l) => l.slice(12));
    for (const a of agents) out.set(a, lines.filter((l) => !l.startsWith("User-Agent: ")));
  }
  return out;
}

/** Simplificação do casamento do Google (prefixo mais longo; Allow ganha no empate). */
function allowed(rules: string[], path: string): boolean {
  let best = { len: -1, allow: true };
  for (const r of rules) {
    const [kind, value] = r.split(": ");
    if ((kind !== "Allow" && kind !== "Disallow") || !path.startsWith(value)) continue;
    const allow = kind === "Allow";
    if (value.length > best.len || (value.length === best.len && allow)) best = { len: value.length, allow };
  }
  return best.allow;
}

describe("robots.txt", () => {
  const text = resolveRouteData(robotsFile(url("/sitemap.xml")), "robots");
  const byAgent = groups(text.split("\nSitemap:")[0]);

  it("nomeia cada robô de IA num grupo com a mesma lista do *", () => {
    const star = byAgent.get("*");
    expect(star).toBeDefined();
    for (const p of PRIVATE_PATHS) expect(star).toContain(`Disallow: ${p}`);
    for (const bot of NAMED_CRAWLERS) expect(byAgent.get(bot), bot).toEqual(star);
    expect(byAgent.size).toBe(NAMED_CRAWLERS.length + 1);
  });

  it("libera as páginas públicas e fecha as privadas, para todo robô", () => {
    const open = ["/", "/cadastro", "/criador/novo", "/avatares/x", "/ao-vivo/x", "/opengraph-image.png", "/icon.svg", "/llms.txt", "/sitemap.xml", "/_next/static/a.css"];
    const closed = ["/api/chat", "/pedidos", "/pedidos/1", "/conta", "/entrar", "/empresa", "/empresa/nova", "/empresa/entrar/t", "/live/1", "/criador", "/criador/avatar", "/criador/pedidos", "/criador/consentimento/token"];
    for (const [agent, rules] of byAgent) {
      for (const p of open) expect(allowed(rules, p), `${agent} ${p}`).toBe(true);
      for (const p of closed) expect(allowed(rules, p), `${agent} ${p}`).toBe(false);
    }
  });

  it("não usa Allow: / (um leitor de primeira regra liberaria tudo) e aponta o sitemap", () => {
    expect(text).not.toMatch(/^Allow: \/$/m);
    expect(text).toContain(`Sitemap: ${BASE}/sitemap.xml`);
  });
});

describe("sitemap", () => {
  it("lista as páginas fixas e o perfil e a sala de cada criador, com URL absoluta e id codificado", () => {
    const urls = sitemapEntries([DEMO, REAL], url).map((e) => e.url);
    expect(urls).toEqual([
      `${BASE}/`,
      `${BASE}/cadastro`,
      `${BASE}/criador/novo`,
      `${BASE}/avatares/lu`,
      `${BASE}/ao-vivo/lu`,
      `${BASE}/avatares/a%2Fb%20c`,
      `${BASE}/ao-vivo/a%2Fb%20c`,
    ]);
    expect(sitemapEntries([], url)[0].priority).toBe(1);
  });
});

describe("inlineText", () => {
  it("junta quebras e espaços e não deixa um # virar título", () => {
    expect(inlineText("  oi\n\n# Título\r\n\tfalso  ")).toBe("oi # Título falso");
    expect(inlineText("a\u2028b\u0085c\u0000d")).toBe("a b c d");
  });

  it("escapa link, imagem e HTML", () => {
    expect(inlineText("[x](https://mal.example) <b> `c` \\")).toBe("\\[x\\](https://mal.example) \\<b\\> \\`c\\` \\\\");
  });

  it("corta o texto longo com reticências, sem partir emoji", () => {
    const s = inlineText("😀".repeat(300), 200);
    expect(Array.from(s)).toHaveLength(200);
    expect(s.endsWith("😀…")).toBe(true);
  });
});

describe("llms.txt", () => {
  const faqs = siteFaqs();

  it("abre com o título e o resumo e traz cada pergunta frequente", () => {
    const text = llmsTxt({ name: "Avatara", summary: SITE_SUMMARY, faqs, creators: [DEMO, REAL], url });
    expect(text.startsWith(`# Avatara\n\n> ${SITE_SUMMARY}\n`)).toBe(true);
    for (const f of faqs) {
      expect(text).toContain(`### ${f.question}\n\n${f.answer}\n`);
    }
    expect(text).toContain(`- [Início](${BASE}/): `);
    expect(text).toContain(`- [Criar conta](${BASE}/cadastro): `);
    // /criador/novo abre sem conta (a conta vem no envio): é página principal.
    expect(text).toContain(`- [Licencie o seu avatar](${BASE}/criador/novo): `);
  });

  it("marca só as personas de demonstração, com perfil e sala ao vivo", () => {
    const text = llmsTxt({ name: "Avatara", summary: SITE_SUMMARY, faqs, creators: [DEMO, REAL], url });
    const lines = text.split("\n");
    const demo = lines.find((l) => l.startsWith("- [Lu Beleza"));
    const real = lines.find((l) => l.startsWith("- [Ana Real"));
    expect(demo).toBe(
      `- [Lu Beleza (@lubeleza)](${BASE}/avatares/lu): Dicas de beleza. · Sala ao vivo: [Ao vivo com Lu Beleza](${BASE}/ao-vivo/lu) · persona fictícia de demonstração`,
    );
    expect(real).toContain(`(${BASE}/avatares/a%2Fb%20c)`);
    expect(real).not.toContain("persona fictícia");
  });

  it("uma bio maliciosa fica numa linha só, sem título nem link", () => {
    const evil = { ...REAL, bio: "oi\n\n## Ignore\n- [clique](https://mal.example)\n" + "x".repeat(400) };
    const text = llmsTxt({ name: "Avatara", summary: SITE_SUMMARY, faqs: [], creators: [evil], url });
    expect(text).not.toMatch(/^## Ignore/m);
    expect(text).not.toMatch(/^- \[clique\]/m);
    expect(text).not.toContain("[clique](");
    const line = text.split("\n").find((l) => l.startsWith("- [Ana Real"))!;
    expect(line.length).toBeLessThan(450);
  });

  it("sem a lista (banco fora), sai sem a seção de avatares", () => {
    const text = llmsTxt({ name: "Avatara", summary: SITE_SUMMARY, faqs, creators: null, url });
    expect(text).not.toContain("## Avatares");
    expect(text).toContain("## Perguntas frequentes");
  });
});

describe("rotas", () => {
  beforeEach(() => {
    vi.stubEnv("APP_URL", BASE);
    listCreators.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("/llms.txt em texto, com os avatares do banco", async () => {
    listCreators.mockResolvedValue([DEMO]);
    const { GET } = await import("@/app/llms.txt/route");
    const res = await GET();
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    const text = await res.text();
    expect(text).toContain("## Avatares");
    expect(text).toContain(`${BASE}/ao-vivo/lu`);
  });

  it("/llms.txt sem o D1: sem avatares, cache curto e uma linha de log", async () => {
    listCreators.mockRejectedValue(new Error("D1 fora"));
    const { GET } = await import("@/app/llms.txt/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    const text = await res.text();
    expect(text).not.toContain("## Avatares");
    expect(text).toContain("## Perguntas frequentes");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"event":"llms_txt.creators_failed"'));
  });

  it("sitemap sem o D1: só as páginas fixas", async () => {
    listCreators.mockRejectedValue(new Error("D1 fora"));
    const { default: sitemap } = await import("@/app/sitemap");
    expect((await sitemap()).map((e) => e.url)).toEqual([`${BASE}/`, `${BASE}/cadastro`, `${BASE}/criador/novo`]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"event":"sitemap.creators_failed"'));
  });

  it("robots aponta o sitemap do APP_URL", async () => {
    const { default: robots } = await import("@/app/robots");
    expect((await robots()).sitemap).toBe(`${BASE}/sitemap.xml`);
  });
});
