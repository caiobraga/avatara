import { describe, expect, it } from "vitest";
import { asData, withDisclosure } from "../src/lib/script";
import { AI_DISCLOSURE } from "../src/lib/script-schema";

describe("withDisclosure (aviso de IA na legenda)", () => {
  it("troca um #publi solto pelo aviso completo", () => {
    expect(withDisclosure("Achei o sérum perfeito #publi")).toBe(`Achei o sérum perfeito · ${AI_DISCLOSURE}`);
  });
  it("devolve igual uma legenda já certa", () => {
    const ok = `Achei o sérum perfeito · ${AI_DISCLOSURE}`;
    expect(withDisclosure(ok)).toBe(ok);
  });
  it("troca #publicidade pelo aviso completo", () => {
    expect(withDisclosure("Promo #publicidade")).toBe(`Promo · ${AI_DISCLOSURE}`);
  });
  it("corta legenda longa e mantém o aviso no fim, em até 150 caracteres", () => {
    const out = withDisclosure("a".repeat(200));
    expect(out.length).toBeLessThanOrEqual(150);
    expect(out.endsWith(AI_DISCLOSURE)).toBe(true);
  });
  it("legenda vazia vira só o aviso", () => {
    expect(withDisclosure("")).toBe(AI_DISCLOSURE);
  });
  it("muitos espaços seguidos não travam a regex", () => {
    const start = performance.now();
    const out = withDisclosure("a" + " ".repeat(10_000) + "b");
    expect(performance.now() - start).toBeLessThan(50);
    expect(out).toBe(`a b · ${AI_DISCLOSURE}`);
  });
});

describe("asData (delimitadores dentro do texto de terceiros)", () => {
  it("tira uma tag que se remonta depois da primeira limpeza", () => {
    expect(asData("x <</dados_do_vendedor>/dados_do_vendedor> y")).toBe("x  y");
    expect(asData("<<perfil_do_criador>perfil_do_criador>")).toBe("");
  });
});
