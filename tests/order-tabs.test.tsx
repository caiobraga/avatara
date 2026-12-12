import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OrderTabs } from "../src/components/OrderTabs";

/** As abas "Pedir vídeo" e "Pedir live" da página do avatar. */
const tabs = [
  { key: "video", label: "Pedir vídeo", hint: "Roteiro e vídeo pronto", content: <p>FORM-VIDEO</p> },
  { key: "live", label: "Pedir live", hint: "O avatar ao vivo no TikTok", content: <p>FORM-LIVE</p> },
];

/** O painel de uma aba, com os atributos dele. */
const panel = (html: string, key: string) => html.match(new RegExp(`<div[^>]*id="painel-pedir-${key}"[^>]*>`))?.[0] ?? "";
const tab = (html: string, key: string) => html.match(new RegExp(`<button[^>]*id="aba-pedir-${key}"[^>]*>`))?.[0] ?? "";

describe("abas do pedido", () => {
  it("começa no vídeo, com as duas abas e os dois formulários montados", () => {
    const html = renderToStaticMarkup(<OrderTabs label="O que contratar" tabs={tabs} />);
    expect(html).toContain('role="tablist"');
    expect(html).toContain("Pedir vídeo");
    expect(html).toContain("Pedir live");
    // O formulário da aba escondida continua na página: trocar de aba não apaga o que foi digitado.
    expect(html).toContain("FORM-VIDEO");
    expect(html).toContain("FORM-LIVE");
    expect(tab(html, "video")).toContain('aria-selected="true"');
    expect(panel(html, "video")).not.toContain("hidden");
    expect(panel(html, "live")).toContain("hidden");
  });

  it("?pedir=live abre na live; um valor desconhecido volta ao vídeo", () => {
    const live = renderToStaticMarkup(<OrderTabs label="x" tabs={tabs} initial="live" />);
    expect(tab(live, "live")).toContain('aria-selected="true"');
    expect(panel(live, "video")).toContain("hidden");
    expect(panel(live, "live")).not.toContain("hidden");
    const other = renderToStaticMarkup(<OrderTabs label="x" tabs={tabs} initial="nada" />);
    expect(tab(other, "video")).toContain('aria-selected="true"');
  });
});
