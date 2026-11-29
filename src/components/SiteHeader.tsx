"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Logo } from "./Logo";

/**
 * Menu fixo: transparente sobre o hero escuro da home e vidro fosco claro
 * depois de rolar (ou em qualquer outra página).
 */
export function SiteHeader({ currencyPicker }: { currencyPicker: ReactNode }) {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  const overHero = pathname === "/" && !scrolled;
  const link = overHero ? "text-white/80 hover:text-white hover:bg-white/10" : "text-ink/80 hover:text-ink hover:bg-black/5";

  return (
    <header
      className={`fixed inset-x-0 top-0 z-30 transition-[background,box-shadow,backdrop-filter] duration-300 ${
        overHero ? "bg-transparent" : "bg-white/70 shadow-[0_1px_0_rgba(0,0,0,0.06)] backdrop-blur-xl"
      }`}
    >
      <nav aria-label="Principal" className="mx-auto flex h-16 w-full max-w-6xl items-center gap-1 px-4 text-sm">
        <Link href="/" className="mr-auto" aria-label="Avatara, início">
          <Logo tone={overHero ? "light" : "dark"} />
        </Link>
        <Link href="/#vitrine" className={`hidden rounded-full px-3 py-1.5 font-medium transition-colors sm:inline-block ${link}`}>
          Ao vivo
        </Link>
        <Link href="/conta" className={`whitespace-nowrap rounded-full px-3 py-1.5 font-medium transition-colors ${link}`}>
          Minha área
        </Link>
        {/* No celular falta espaço: a moeda fica a do país (Cloudflare), e o seletor aparece do sm para cima. */}
        <span className={`hidden sm:inline ${overHero ? "text-white" : "text-ink"}`}>{currencyPicker}</span>
        <Link
          href="/criador"
          className={`ml-1 whitespace-nowrap rounded-full px-4 py-1.5 font-semibold transition-colors ${
            overHero ? "bg-white text-ink hover:bg-white/90" : "bg-ink text-white hover:bg-black"
          }`}
        >
          Sou criador
        </Link>
      </nav>
    </header>
  );
}
