import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import { Suspense } from "react";
import { CurrencyPicker } from "@/components/CurrencyPicker";
import { LogoMark } from "@/components/Logo";
import { SiteHeader } from "@/components/SiteHeader";
import { CURRENCIES } from "@/lib/currency";
import { getRegion } from "@/lib/region";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Avatara · avatares de criadores para live commerce",
  description:
    "Marketplace onde criadores licenciam o próprio avatar de IA. O avatar conversa ao vivo, apresenta produtos do TikTok Shop, da Shopee e do Mercado Livre, e o criador recebe por cada uso.",
};

export const viewport: Viewport = { themeColor: "#0c0d14" };

async function RegionCurrency() {
  const region = await getRegion();
  return <CurrencyPicker current={region.currency} options={CURRENCIES} />;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <SiteHeader
          currencyPicker={
            <Suspense fallback={<span className="inline-block w-24" />}>
              <RegionCurrency />
            </Suspense>
          }
        />
        <div className="flex flex-1 flex-col pt-16">{children}</div>
        <footer className="mt-auto bg-ink px-4 py-12 text-sm text-white/60">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-start justify-between gap-8">
            <div className="max-w-sm space-y-3">
              <p className="flex items-center gap-2 text-xl font-extrabold tracking-[-0.03em] text-white">
                <LogoMark /> avatara
              </p>
              <p>
                O avatar é do criador, a licença é do criador e a maior parte do dinheiro também. Projeto do Hack
                Brasil 2026.
              </p>
            </div>
            <div className="space-y-1 text-xs">
              <p>Cobrança em reais por Pix (AbacatePay, Modo Teste). Outras moedas: valor aproximado pelo câmbio do dia.</p>
              <p>Câmbio: ExchangeRate-API (exchangerate-api.com), com reserva no Banco Central Europeu.</p>
              <p>Todo conteúdo dos avatares é gerado por IA e identificado como publicidade.</p>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
