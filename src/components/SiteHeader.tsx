"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import type { AccountRole } from "@/lib/account";
import { ROLE_NAV, VISITOR_NAV, type NavItem, type RoleNav } from "@/lib/nav";
import { Logo } from "./Logo";

/**
 * Cookie com o menu escolhido (Empresa ou Criador) num navegador que tem os dois
 * perfis. O layout lê o mesmo nome no servidor (app/layout.tsx): mude os dois juntos.
 */
const MENU_COOKIE = "avatara_menu";

/** Os perfis deste navegador, lidos no servidor (app/layout.tsx). */
export interface HeaderAccount {
  signedIn: boolean;
  roles: AccountRole[];
  /** O último menu escolhido no seletor, se houver. */
  preferred: AccountRole | null;
}

/** A área de um perfil pelo endereço: dentro de /empresa, o menu da empresa. */
function areaRole(pathname: string): AccountRole | null {
  if (pathname === "/empresa" || pathname.startsWith("/empresa/")) return "company";
  if (pathname === "/criador" || pathname.startsWith("/criador/")) return "creator";
  return null;
}

/** Só o caminho do link ("/cadastro?perfil=x" e "/#vitrine" não marcam página). */
const plainPath = (href: string) => (/[?#]/.test(href) ? null : href);

/** O item atual: o de caminho mais longo que é o começo do endereço ("/empresa/pedidos" ganha de "/empresa"). */
function currentHref(items: NavItem[], pathname: string): string | null {
  let best: string | null = null;
  for (const it of items) {
    const p = plainPath(it.href);
    if (!p) continue;
    if ((pathname === p || pathname.startsWith(`${p}/`)) && (!best || p.length > best.length)) best = p;
  }
  return best;
}

/**
 * Menu fixo: transparente no topo da home e com fundo claro
 * depois de rolar (ou em qualquer outra página). Os links mudam com o perfil do
 * navegador (lib/nav.ts): visitante, empresa ou criador; com os dois perfis, um
 * seletor troca o menu. Abaixo de lg, os links ficam num painel que abre pelo
 * botão e fecha ao trocar de página ou com Esc. `account` null: ainda lendo o
 * perfil, a marca já aparece. `placeholder`: o fallback do Suspense, que fica no
 * HTML junto com o menu de verdade; ele usa div em vez de header e nav, para a
 * página ter um só cabeçalho e um só menu "Principal".
 */
export function SiteHeader({
  currencyPicker,
  account,
  placeholder = false,
}: {
  currencyPicker: ReactNode;
  account: HeaderAccount | null;
  placeholder?: boolean;
}) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Aberto só na página em que foi aberto: trocar de página fecha o menu sem efeito.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === pathname;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // O menu escolhido no seletor: vale na página em que foi escolhido e vira a preferência.
  const roles = account?.roles ?? [];
  const [picked, setPicked] = useState<{ role: AccountRole; at: string } | null>(null);
  const [preferred, setPreferred] = useState<AccountRole | null>(account?.preferred ?? null);
  const area = areaRole(pathname);
  const candidates: (AccountRole | null)[] = [picked?.at === pathname ? picked.role : null, area, preferred, roles[0] ?? null];
  const role = candidates.find((r): r is AccountRole => r !== null && roles.includes(r)) ?? null;
  let nav: RoleNav | null = account ? (role ? ROLE_NAV[role] : VISITOR_NAV) : null;
  if (account?.signedIn && !role) {
    nav = {
      label: "Minha conta",
      items: [{ href: "/#vitrine", label: "Avatares" }, { href: "/conta", label: "Conta" }],
      cta: { href: "/cadastro", label: "Completar cadastro" },
    };
  } else if (account?.signedIn && role === "company") {
    nav = { ...ROLE_NAV.company, items: [...ROLE_NAV.company.items, { href: "/conta", label: "Conta" }] };
  }
  const here = nav ? currentHref([...nav.items, nav.cta], pathname) : null;

  const pick = (r: AccountRole) => {
    setPicked({ role: r, at: pathname });
    setPreferred(r);
    document.cookie = `${MENU_COOKIE}=${r}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  };

  // Aberto: o foco vai para o primeiro link; Esc fecha e devolve o foco ao botão.
  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenAt(null);
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const home = pathname === "/";
  const overHero = home && !scrolled && !open;
  const link = "text-ink hover:text-brand-2 hover:bg-brand-2/5 aria-[current=page]:bg-brand-2/10 aria-[current=page]:text-brand-2";
  const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2";
  const showSwitcher = roles.length > 1 && role !== null;

  const Bar = placeholder ? "div" : "header";
  const Nav = placeholder ? "div" : "nav";

  return (
    <Bar
      className={`fixed inset-x-0 top-0 z-30 transition-[background,box-shadow,backdrop-filter] duration-300 ${
        overHero ? "bg-transparent" : "bg-white/90 shadow-[0_1px_0_rgba(30,22,67,0.08)] backdrop-blur-xl"
      }`}
    >
      <Nav
        aria-label={placeholder ? undefined : "Principal"}
        className={`mx-auto flex w-full items-center gap-1 text-sm ${
          home
            ? `max-w-[1440px] px-[19px] lg:px-[min(5.278%,76px)] ${overHero ? "h-[68px] lg:h-[clamp(80px,7.5vw,108px)]" : "h-16"}`
            : "h-16 max-w-6xl px-4 sm:px-6"
        }`}
      >
        <Link href="/" className={`mr-auto shrink-0 rounded-full ${focus} ${home ? "[--logo-size:21px] lg:[--logo-size:clamp(24px,2.083vw,30px)]" : ""}`} aria-label="Avatara, início">
          <Logo />
        </Link>

        {showSwitcher && (
          <RoleSwitcher roles={roles} role={role} onPick={pick} tone="dark" className="mr-2 hidden lg:flex" />
        )}

        {nav?.items.map((l) => (
          <AreaLink
            key={l.href}
            href={l.href}
            aria-current={here === l.href ? "page" : undefined}
            className={`hidden whitespace-nowrap rounded-full py-1.5 transition-colors lg:inline-block ${link} ${focus} ${
              home && !showSwitcher ? "px-[min(1.145vw,16.5px)] text-[clamp(15px,1.18vw,17px)] font-[530]" : "px-3 font-medium"
            }`}
          >
            {l.label}
          </AreaLink>
        ))}

        {!home && <span className="ml-1 text-ink">{currencyPicker}</span>}

        {nav && (
          <AreaLink
            href={nav.cta.href}
            className={`whitespace-nowrap rounded-full bg-brand font-semibold text-white transition-colors hover:bg-brand-1 ${focus} ${
              home
                ? `ml-auto px-[15px] py-[10px] text-[13px] lg:px-[25px] lg:py-[14px] lg:text-[clamp(15px,1.18vw,17px)] ${role ? "hidden sm:inline-block" : ""}`
                : "ml-1 hidden px-4 py-1.5 sm:inline-block"
            }`}
          >
            {nav.cta.label}
          </AreaLink>
        )}

        {nav && (
          <button
            ref={buttonRef}
            type="button"
            aria-expanded={open}
            aria-controls="menu-celular"
            aria-label={open ? "Fechar o menu" : "Abrir o menu"}
            onClick={() => setOpenAt(open ? null : pathname)}
            className={`ml-1 grid size-9 shrink-0 place-items-center rounded-full transition-colors lg:hidden ${link} ${focus}`}
          >
            <svg aria-hidden viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              {open ? <path d="M5 5l10 10M15 5L5 15" /> : <path d="M3 6h14M3 10h14M3 14h14" />}
            </svg>
          </button>
        )}
      </Nav>

      {open && nav && (
        <div
          id="menu-celular"
          ref={panelRef}
          className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-black/5 bg-white/95 shadow-[0_24px_48px_-24px_rgba(12,13,20,0.35)] backdrop-blur-xl lg:hidden"
        >
          <div className="mx-auto grid w-full max-w-6xl gap-4 px-4 pb-5 pt-4 sm:px-6">
            {showSwitcher && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">Menu de</p>
                <RoleSwitcher roles={roles} role={role} onPick={pick} tone="dark" />
              </div>
            )}
            <ul className="grid gap-1 text-base">
              {nav.items.map((l) => (
                <li key={l.href}>
                  <AreaLink
                    href={l.href}
                    onClick={() => setOpenAt(null)}
                    aria-current={here === l.href ? "page" : undefined}
                    className={`flex items-center justify-between rounded-2xl px-4 py-3 font-medium text-ink transition hover:bg-black/5 aria-[current=page]:bg-ink/[0.06] aria-[current=page]:font-semibold ${focus}`}
                  >
                    {l.label}
                    <span aria-hidden className="text-muted">
                      →
                    </span>
                  </AreaLink>
                </li>
              ))}
            </ul>
            <AreaLink
              href={nav.cta.href}
              onClick={() => setOpenAt(null)}
              className={`bg-brand flex h-12 items-center justify-center rounded-full px-6 font-semibold text-white shadow-[0_8px_24px_-10px_rgba(76,92,232,0.7)] ${focus}`}
            >
              {nav.cta.label}
            </AreaLink>
          </div>
        </div>
      )}
    </Bar>
  );
}

/** Seletor compacto Empresa / Criador, para quem tem os dois perfis neste navegador. */
function RoleSwitcher({
  roles,
  role,
  onPick,
  tone,
  className = "flex",
}: {
  roles: AccountRole[];
  role: AccountRole;
  onPick: (r: AccountRole) => void;
  tone: "light" | "dark";
  /** Precisa trazer o display (flex, hidden lg:flex). */
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Trocar o menu"
      className={`items-center gap-0.5 rounded-full p-0.5 text-xs font-semibold ${
        tone === "light" ? "bg-white/10 ring-1 ring-white/15" : "bg-black/5 ring-1 ring-black/5"
      } ${className}`}
    >
      {roles.map((r) => {
        const on = r === role;
        return (
          <button
            key={r}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(r)}
            className={`h-7 whitespace-nowrap rounded-full px-3 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 ${
              on ? "bg-white text-ink shadow-sm" : tone === "light" ? "text-white/75 hover:text-white" : "text-ink/60 hover:text-ink"
            }`}
          >
            {ROLE_NAV[r].label}
          </button>
        );
      })}
    </div>
  );
}

type AreaLinkProps = Omit<ComponentProps<typeof Link>, "href"> & { href: string };

/**
 * Link do menu que mantém o avatar escolhido (?id=) dentro da área do criador:
 * quem tem dois avatares não cai no outro ao trocar de página. useSearchParams
 * fica num Suspense próprio; até ele ler o endereço, vale o link sem o id.
 */
function AreaLink(props: AreaLinkProps) {
  return (
    <Suspense fallback={<Link {...props} />}>
      <AreaLinkWithAvatar {...props} />
    </Suspense>
  );
}

function AreaLinkWithAvatar({ href, ...props }: AreaLinkProps) {
  const pathname = usePathname();
  const id = useSearchParams().get("id");
  const keep = id && pathname.startsWith("/criador") && href.startsWith("/criador") && !href.includes("?");
  return <Link {...props} href={keep ? `${href}?id=${encodeURIComponent(id)}` : href} />;
}

