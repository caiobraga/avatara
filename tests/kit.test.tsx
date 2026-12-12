import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChoiceCard, PageHeader, Stepper, SummaryList, SummaryRow } from "../src/components/kit";

/** O kit de interface (components/kit.tsx): marcação e acessibilidade, sem navegador. */
describe("kit de interface", () => {
  it("Stepper marca a etapa atual, as concluídas e a legenda do celular", () => {
    const html = renderToStaticMarkup(
      <Stepper
        label="Etapas do pedido"
        steps={[
          { label: "Roteiro", state: "done" },
          { label: "Pagamento", state: "done" },
          { label: "Aprovação do criador", state: "current" },
          { label: "Vídeo", state: "todo" },
        ]}
      />,
    );
    expect(html).toContain('aria-label="Etapas do pedido"');
    // Uma etapa atual só, com aria-current="step".
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    expect(html).toContain("Aprovação do criador (etapa atual)");
    expect(html).toContain("Roteiro (concluída)");
    expect(html).toContain("Vídeo (a fazer)");
    // No celular, a etapa atual aparece por extenso embaixo da linha.
    expect(html).toMatch(/Etapa <!-- -->3<!-- --> de <!-- -->4|Etapa 3 de 4/);
    // O texto das etapas nunca quebra.
    expect(html).toMatch(/whitespace-nowrap[^"]*md:inline/);
  });

  it("Stepper sem etapa atual não mostra a legenda do celular", () => {
    const html = renderToStaticMarkup(<Stepper steps={[{ label: "Live", state: "done" }]} />);
    expect(html).not.toContain("Etapa ");
    expect(html).not.toContain("aria-current");
  });

  it("ChoiceCard põe o controle dentro do label e o preço à direita", () => {
    const html = renderToStaticMarkup(
      <ChoiceCard
        control={<input type="radio" name="provider" value="anam" defaultChecked />}
        title="Rosto e ombros"
        badge={<span>Padrão</span>}
        aside="R$ 5,99/min"
        description="Vídeo vertical com o avatar realista."
        note="Pede uma foto do produto."
        footer={<button type="button">Deixar como padrão</button>}
      />,
    );
    // O input fica dentro do <label>: o cartão inteiro é a área de toque.
    expect(html).toMatch(/<label[^>]*>.*<input[^>]*(value="anam"[^>]*checked|checked[^>]*value="anam")/);
    expect(html).toContain("Rosto e ombros");
    expect(html).toContain("Padrão");
    // O preço na terceira coluna, alinhado à direita, sem quebrar e com números tabulares.
    expect(html).toMatch(/grid-cols-\[auto_minmax\(0,1fr\)_auto\]/);
    expect(html).toMatch(/<span class="[^"]*whitespace-nowrap[^"]*text-right[^"]*tabular-nums[^"]*">R\$ 5,99\/min<\/span>/);
    expect(html).toContain("Pede uma foto do produto.");
    // O rodapé fica fora do label: o botão não marca o rádio.
    expect(html.indexOf("Deixar como padrão")).toBeGreaterThan(html.indexOf("</label>"));
  });

  it("PageHeader tem um h1, o sobretítulo, a frase, as ações e o link de volta", () => {
    const html = renderToStaticMarkup(
      <PageHeader
        back={{ href: "/pedidos", label: "Meus pedidos" }}
        eyebrow="Pedidos"
        title="Meus pedidos"
        description="Os pedidos deste navegador."
        actions={<button type="button">Novo pedido</button>}
      />,
    );
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toMatch(/<h1[^>]*>Meus pedidos<\/h1>/);
    expect(html).toContain('href="/pedidos"');
    expect(html).toContain("Pedidos");
    expect(html).toContain("Os pedidos deste navegador.");
    expect(html).toContain("Novo pedido");
  });

  it("SummaryRow alinha o valor à direita em números tabulares", () => {
    const html = renderToStaticMarkup(
      <SummaryList>
        <SummaryRow label="Licença" value="R$ 4,00" />
        <SummaryRow label="Total" value="R$ 5,99" strong />
      </SummaryList>,
    );
    expect(html).toMatch(/^<dl/);
    expect(html).toMatch(/<dd class="[^"]*text-right[^"]*tabular-nums[^"]*">R\$ 4,00<\/dd>/);
  });
});
