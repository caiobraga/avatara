import type { Metadata } from "next";

/**
 * A área da empresa: só para quem tem o cookie, fora dos buscadores. O menu da
 * área (Painel, Pedidos, Produtos, Perfil) é o do topo do site (lib/nav.ts);
 * cada página monta a própria largura com o PageShell do kit.
 */
export const metadata: Metadata = { title: "Minha empresa", robots: { index: false } };

export default function CompanyLayout({ children }: LayoutProps<"/empresa">) {
  return children;
}
