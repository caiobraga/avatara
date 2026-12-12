import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

/** O formulário do pedido com os provedores e o começo vindo do catálogo da empresa. */
vi.mock("@/app/actions", () => ({ createOrderAction: vi.fn() }));

import { OrderForm } from "../src/components/OrderForm";

const providers = [
  { id: "anam", label: "Rosto e ombros", description: "d", fullBody: false, minutePrice: "R$ 5,99" },
  { id: "kling", label: "Corpo inteiro, econômico", description: "d", fullBody: true, minutePrice: "R$ 27,00" },
] as const;

describe("formulário do pedido", () => {
  it("mostra um cartão por provedor, com o preço, e começa pelo primeiro", () => {
    const html = renderToStaticMarkup(<OrderForm creatorId="c1" creatorName="Bella Moda" providers={[...providers]} />);
    expect(html).toContain("Rosto e ombros");
    expect(html).toContain("Corpo inteiro, econômico");
    expect(html).toContain("R$ 27,00");
    expect(html).toMatch(/value="anam"[^>]*checked|checked[^>]*value="anam"/);
  });

  it("começa com o produto do catálogo e o campo escondido da origem", () => {
    const html = renderToStaticMarkup(
      <OrderForm
        creatorId="c1"
        creatorName="Bella Moda"
        providers={[...providers]}
        initial={{
          sellerName: "Loja Teste",
          marketplace: "shopee",
          productName: "Sérum 30 ml",
          productPrice: "49,90",
          productDetails: "Sérum leve de vitamina C, absorve rápido.",
          hasProductImage: true,
          source: { companyProductId: "p1" },
        }}
      />,
    );
    expect(html).toContain('value="Loja Teste"');
    expect(html).toContain('value="Sérum 30 ml"');
    expect(html).toContain('value="49,90"');
    expect(html).toContain("Sérum leve de vitamina C");
    expect(html).toMatch(/name="companyProductId"[^>]*value="p1"|value="p1"[^>]*name="companyProductId"/);
  });
});
