import type { AccountRole } from "./account";

/**
 * Os menus do topo, um por perfil, focados no que cada um mais usa. Visitante:
 * conhecer e se cadastrar. Empresa: pedir vídeos e acompanhar. Criador: aprovar
 * pedidos e cuidar do perfil e do avatar. Só dados: lib/account.ts diz o perfil,
 * e components/SiteHeader.tsx desenha.
 */
export interface NavItem {
  href: string;
  label: string;
}

export interface RoleNav {
  /** Nome do perfil no seletor, quando o navegador tem os dois. */
  label: string;
  items: NavItem[];
  /** O botão em destaque à direita. */
  cta: NavItem;
}

export const VISITOR_NAV: RoleNav = {
  label: "Visitante",
  items: [
    { href: "/#vitrine", label: "Avatares" },
    { href: "/cadastro?perfil=empresa", label: "Para empresas" },
    { href: "/cadastro?perfil=criador", label: "Para criadores" },
    { href: "/pedidos", label: "Meus pedidos" },
    { href: "/entrar", label: "Entrar" },
  ],
  cta: { href: "/cadastro", label: "Criar conta" },
};

export const ROLE_NAV: Record<AccountRole, RoleNav> = {
  company: {
    label: "Empresa",
    items: [
      { href: "/empresa", label: "Painel" },
      { href: "/empresa/pedidos", label: "Pedidos" },
      { href: "/empresa/produtos", label: "Produtos" },
      { href: "/empresa/perfil", label: "Perfil" },
    ],
    cta: { href: "/#vitrine", label: "Pedir vídeo" },
  },
  creator: {
    label: "Criador",
    items: [
      { href: "/criador", label: "Painel" },
      { href: "/criador/pedidos", label: "Pedidos" },
      { href: "/criador/estudio", label: "Estúdio" },
      { href: "/criador/videos", label: "Vídeos" },
      { href: "/criador/avatar", label: "Meu avatar" },
      { href: "/criador/perfil", label: "Perfil" },
      { href: "/conta", label: "Conta" },
    ],
    cta: { href: "/criador/pedidos", label: "Aprovar pedidos" },
  },
};
