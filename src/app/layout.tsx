import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Avatara · avatares de criadores para vender no TikTok Shop e na Shopee",
  description:
    "Marketplace onde criadores licenciam o próprio avatar de IA e lojistas contratam vídeos de produto, com consentimento, aprovação do criador e selo de IA.",
};

export const viewport: Viewport = { themeColor: "#16131a" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <header className="sticky top-0 z-10 border-b border-black/5 bg-[#fbf8f5]/90 backdrop-blur">
          <nav className="mx-auto flex w-full max-w-6xl items-center gap-1 px-4 py-3 text-sm">
            <Link href="/" className="mr-auto flex items-center gap-2 text-lg font-semibold tracking-tight">
              <span className="grid size-8 place-items-center rounded-xl bg-gradient-to-br from-fuchsia-600 to-orange-500 text-white">
                A
              </span>
              Avatara
            </Link>
            <Link href="/" className="hidden rounded-full px-3 py-1.5 hover:bg-black/5 sm:inline-block">
              Vitrine
            </Link>
            <Link href="/pedidos" className="whitespace-nowrap rounded-full px-3 py-1.5 hover:bg-black/5">
              Meus pedidos
            </Link>
            <Link href="/criador" className="whitespace-nowrap rounded-full bg-[#16131a] px-3 py-1.5 text-white hover:bg-black">
              Sou criador
            </Link>
          </nav>
        </header>
        {children}
        <footer className="mt-auto px-4 py-8 text-center text-xs text-stone-400">
          Avatara · Hack Brasil 2026 · Pagamentos no Modo Teste da AbacatePay · personas de demonstração fictícias
        </footer>
      </body>
    </html>
  );
}
