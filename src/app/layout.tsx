import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { Geist_Mono } from "next/font/google";
import { cookies } from "next/headers";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { CurrencyPicker } from "@/components/CurrencyPicker";
import { JsonLd } from "@/components/JsonLd";
import { Logo } from "@/components/Logo";
import { SiteHeader, type HeaderAccount } from "@/components/SiteHeader";
import { currentAccount, type AccountRole } from "@/lib/account";
import { CURRENCIES } from "@/lib/currency";
import { getRegion } from "@/lib/region";
import { SITE_NAME, siteUrl } from "@/lib/site";
import { organizationJsonLd, websiteJsonLd } from "@/lib/structured-data";
import "./globals.css";

const dmSans = localFont({
  src: "./fonts/dm-sans.woff2",
  variable: "--font-dm",
  weight: "100 1000",
  display: "swap",
});
// font-mono só aparece no código Pix do pedido: não vale pré-carregar em toda página.
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], preload: false });

export const metadata: Metadata = {
  // Base das URLs absolutas da imagem de prévia (opengraph-image.png).
  metadataBase: siteUrl(),
  title: { default: "Avatara · avatares de criadores para live commerce", template: "%s · Avatara" },
  // Só o que vale para toda página. Canonical e openGraph.url ficam em cada página:
  // aqui, toda página herdaria o endereço da home.
  applicationName: SITE_NAME,
  keywords: [
    "live commerce",
    "avatar de IA",
    "avatar de criador",
    "licença de imagem",
    "vídeo de produto",
    "TikTok Shop",
    "Shopee",
    "Mercado Livre",
  ],
  // Preços e códigos Pix não viram links de telefone no celular.
  formatDetection: { telephone: false, email: false, address: false },
  openGraph: { type: "website", locale: "pt_BR", siteName: "Avatara" },
  twitter: { card: "summary_large_image" },
  description:
    "Marketplace onde criadores licenciam o próprio avatar de IA. O avatar conversa ao vivo, apresenta produtos do TikTok Shop, da Shopee e do Mercado Livre, e o criador recebe por cada uso.",
};

export const viewport: Viewport = { themeColor: "#f1f0ff" };

async function RegionCurrency() {
  const region = await getRegion();
  return <CurrencyPicker current={region.currency} options={CURRENCIES} />;
}

/** O mesmo nome do cookie do seletor de menu em components/SiteHeader.tsx. */
const MENU_COOKIE = "avatara_menu";

/**
 * O menu do topo com o perfil deste navegador (lib/account.ts). Lê cookies, então
 * fica dentro de um Suspense: a página não espera por ele. Se a leitura falhar,
 * o menu é o de visitante.
 */
async function HeaderWithAccount({ currencyPicker }: { currencyPicker: ReactNode }) {
  // Por requisição: o menu nunca sai pré-renderizado com o perfil de visitante.
  await connection();
  const [{ roles, signedIn }, jar] = await Promise.all([
    currentAccount().then(
      (a) => ({ roles: a.roles, signedIn: a.signedIn }),
      (err) => {
        // Erros internos do Next (renderização dinâmica, redirect) não são falha de leitura.
        unstable_rethrow(err);
        console.error(JSON.stringify({ event: "account.read_failed", error: String(err) }));
        return { roles: [] as AccountRole[], signedIn: false };
      },
    ),
    cookies(),
  ]);
  const saved = jar.get(MENU_COOKIE)?.value;
  const account: HeaderAccount = {
    signedIn,
    roles,
    preferred: roles.find((r) => r === saved) ?? null,
  };
  return <SiteHeader currencyPicker={currencyPicker} account={account} />;
}

/** Links do rodapé: os mesmos destinos do menu de visitante (lib/nav.ts). */
const FOOTER_LINKS = [
  { href: "/#vitrine", label: "Avatares" },
  { href: "/cadastro?perfil=empresa", label: "Para empresas" },
  { href: "/cadastro?perfil=criador", label: "Para criadores" },
  { href: "/pedidos", label: "Meus pedidos" },
  { href: "/cadastro", label: "Criar conta" },
] as const;

export default function RootLayout({ children }: LayoutProps<"/">) {
  const currencyPicker = (
    <Suspense fallback={<span className="inline-block w-24" />}>
      <RegionCurrency />
    </Suspense>
  );
  return (
    <html lang="pt-BR" className={`${dmSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        {/* Quem somos e o site, para buscadores e IAs (lib/structured-data.ts): uma vez, em toda página. */}
        <JsonLd data={organizationJsonLd()} />
        <JsonLd data={websiteJsonLd()} />
        {/* GEO: aponta o resumo em texto puro para leitores de IA (o React leva o link para o <head>). */}
        <link rel="alternate" type="text/plain" href="/llms.txt" title="Resumo do Avatara para leitores de IA" />
        <Suspense fallback={<SiteHeader currencyPicker={currencyPicker} account={null} placeholder />}>
          <HeaderWithAccount currencyPicker={currencyPicker} />
        </Suspense>
        <div className="flex flex-1 flex-col pt-16">{children}</div>
        <footer className="mt-auto bg-ink px-4 py-14 text-sm text-white/60 sm:px-6">
          <div className="mx-auto grid w-full max-w-6xl gap-10 md:grid-cols-[1.2fr_1fr_1.2fr]">
            <div className="max-w-sm space-y-3">
              <p>
                <Logo tone="light" />
              </p>
              <p className="leading-relaxed">
                O avatar é do criador, e a licença de cada minuto vai inteira para ele. Projeto do Hack Brasil 2026.
              </p>
            </div>
            <nav aria-label="Rodapé">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/60">Navegar</p>
              <ul className="mt-4 grid gap-2.5 font-medium text-white/80">
                {FOOTER_LINKS.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="rounded transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="space-y-2 text-xs leading-relaxed">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-white/60">Transparência</p>
              <p>Cobrança em reais por Pix, cartão ou boleto (AbacatePay, Modo Teste). Outras moedas: valor aproximado pelo câmbio do dia.</p>
              <p>Câmbio: ExchangeRate-API (exchangerate-api.com), com reserva no Banco Central Europeu.</p>
              <p>Todo conteúdo dos avatares é gerado por IA e identificado como publicidade.</p>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
