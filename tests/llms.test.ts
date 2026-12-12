import { describe, expect, it } from "vitest";
import { buildLlmsFullTxt, buildLlmsTxt, mdText, type LlmsCreator } from "../src/lib/llms";
import { PERSONAS } from "../src/lib/personas";

const site = new URL("https://avatara.example");

const demos: LlmsCreator[] = PERSONAS.map((p) => ({
  id: `demo-${p.slug}`,
  name: p.name,
  handle: p.handle,
  bio: p.bio,
  niches: p.niches,
  voiceStyle: p.voiceStyle,
  priceCents: p.priceCents,
  blockedCategories: p.blocked,
  autoApprove: false,
  demo: true,
}));

const tricky: LlmsCreator = {
  ...demos[0],
  id: "abc 1/2",
  name: "Ana [Oficial] *Top*",
  handle: "@ana_top",
  bio: "Linha 1\n# Não é título\n> nem citação <b>",
  demo: false,
};

/** Todos os destinos de link markdown: [texto](destino). */
function linkTargets(md: string): string[] {
  return [...md.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
}

describe("buildLlmsTxt", () => {
  const md = buildLlmsTxt({ site, creators: demos, feeBps: 2000 });

  it("começa com o título e tem o resumo em citação logo depois", () => {
    const lines = md.split("\n");
    expect(lines[0]).toBe("# Avatara");
    expect(lines[1]).toBe("");
    expect(lines[2]).toMatch(/^> \S/);
  });

  it("tem só um H1 e as seções em H2, com Optional por último", () => {
    expect(md.match(/^# /gm)).toHaveLength(1);
    const h2 = md.match(/^## .+$/gm) ?? [];
    expect(h2).toEqual(["## Páginas principais", "## Avatares", "## Salas ao vivo", "## Optional"]);
  });

  it("todos os links são absolutos no endereço do site", () => {
    const targets = linkTargets(md);
    expect(targets.length).toBeGreaterThan(2 * demos.length);
    for (const t of targets) expect(t.startsWith("https://avatara.example/")).toBe(true);
    expect(md).toContain("(https://avatara.example/criador/novo)");
    expect(md).toContain("(https://avatara.example/avatares/demo-lubeleza)");
    expect(md).toContain("(https://avatara.example/ao-vivo/demo-lubeleza)");
    expect(md).toContain("(https://avatara.example/llms-full.txt)");
  });

  it("traz os fatos do código: parte do criador, plano reduzido, selo e LGPD", () => {
    expect(md).toContain("recebe 80% de cada vídeo");
    expect(md).toContain("R$ 19,90");
    expect(md).toContain("#publi");
    expect(md).toContain("LGPD");
    expect(md).toContain("R$ 149,00");
    expect(md).not.toContain(" ");
  });

  it("a parte do criador segue a taxa configurada", () => {
    expect(buildLlmsTxt({ site, creators: [], feeBps: 1750 })).toContain("recebe 82,5% de cada vídeo");
  });

  it("sem criadores (banco fora do ar), sai só com as páginas fixas", () => {
    const empty = buildLlmsTxt({ site, creators: [], feeBps: 2000 });
    expect(empty).toContain("## Páginas principais");
    expect(empty).not.toContain("## Avatares");
    expect(empty).not.toContain("## Salas ao vivo");
    expect(empty).toContain("## Optional");
  });

  it("escapa o que quebraria o markdown no nome e codifica o id na URL", () => {
    const out = buildLlmsTxt({ site, creators: [tricky], feeBps: 2000 });
    expect(out).toContain("- [Ana \\[Oficial\\] \\*Top\\* (@ana\\_top)](https://avatara.example/avatares/abc%201%2F2):");
    expect(out).toContain("(https://avatara.example/ao-vivo/abc%201%2F2)");
    expect(out).not.toMatch(/^# Não é título/m);
    expect(out).not.toMatch(/^> nem citação/m);
    expect(out).not.toContain("<b>");
  });
});

describe("buildLlmsFullTxt", () => {
  const md = buildLlmsFullTxt({ site, creators: demos, feeBps: 2000 });

  it("começa igual ao llms.txt e aponta de volta para ele", () => {
    expect(md.startsWith("# Avatara\n\n> ")).toBe(true);
    expect(md).toContain("(https://avatara.example/llms.txt)");
    for (const t of linkTargets(md)) expect(t.startsWith("https://avatara.example/")).toBe(true);
  });

  it("tem como funciona, perguntas frequentes e as regras para todos", () => {
    expect(md).toContain("## Como funciona");
    expect(md).toContain("## Perguntas frequentes");
    expect(md).toContain("## Regras para todos os avatares");
    expect(md).toContain("- apostas, cassinos e jogos de azar");
  });

  it("detalha cada criador com bio, nichos, preço, parte dele e o que não divulga", () => {
    const lu = PERSONAS[0];
    expect(md).toContain("### Lu Beleza (@lubeleza)");
    expect(md).toContain(`- Bio: ${lu.bio}`);
    expect(md).toContain("- Nichos: beleza, moda");
    expect(md).toContain("- Preço por vídeo: R$ 149,00 (R$ 119,20 vão para o criador), pago por Pix");
    expect(md).toContain("- Não divulga: bebidas alcoólicas; nada das categorias proibidas para todos");
    expect(md).toContain("- Persona de demonstração:");
    expect(md.match(/^### .+\(@/gm)).toHaveLength(demos.length);
  });

  it("sem criadores, não tem a seção de avatares", () => {
    expect(buildLlmsFullTxt({ site, creators: [], feeBps: 2000 })).not.toContain("## Avatares");
  });
});

describe("mdText", () => {
  it("junta as linhas e escapa os caracteres de markdown", () => {
    expect(mdText("  a\n\n b  ")).toBe("a b");
    expect(mdText("[x](y) *z* _w_ `c` #h <i> a|b ~s\\")).toBe(
      "\\[x\\](y) \\*z\\* \\_w\\_ \\`c\\` \\#h \\<i\\> a\\|b \\~s\\\\",
    );
  });
});
