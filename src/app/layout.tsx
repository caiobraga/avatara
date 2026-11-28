import type { Metadata, Viewport } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Avatara · avatares de criadores para live commerce",
  description:
    "Marketplace onde criadores licenciam o próprio avatar de IA. O avatar conversa ao vivo, apresenta produtos do TikTok Shop, da Shopee e do Mercado Livre, e o criador recebe por cada uso.",
};

export const viewport: Viewport = { themeColor: "#0c0d14" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className={`${inter.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <header className="sticky top-0 z-20 border-b border-black/5 bg-background/80 backdrop-blur-xl">
          <nav className="mx-auto flex w-full max-w-6xl items-center gap-1 px-4 py-3 text-sm">
            <Link href="/" className="mr-auto flex items-center gap-2 text-lg font-extrabold tracking-tight">
              <span className="relative grid size-8 place-items-center overflow-hidden rounded-xl bg-ink">
                <span className="bg-brand absolute inset-1 rounded-lg opacity-90" />
                <span className="relative text-sm font-black text-white">A</span>
              </span>
              Avatara
            </Link>
            <Link href="/#vitrine" className="hidden rounded-full px-3 py-1.5 font-medium hover:bg-black/5 sm:inline-block">
              Ao vivo
            </Link>
            <Link href="/pedidos" className="whitespace-nowrap rounded-full px-3 py-1.5 font-medium hover:bg-black/5">
              Meus pedidos
            </Link>
            <Link href="/criador" className="whitespace-nowrap rounded-full bg-ink px-4 py-1.5 font-semibold text-white hover:bg-black">
              Sou criador
            </Link>
          </nav>
        </header>
        {children}
        <footer className="mt-auto bg-ink px-4 py-10 text-sm text-white/60">
          <div className="mx-auto flex w-full max-w-6xl flex-wrap items-start justify-between gap-6">
            <div className="max-w-sm space-y-2">
              <p className="text-lg font-extrabold text-white">Avatara</p>
              <p>
                O avatar é do criador, a licença é do criador e a maior parte do dinheiro também. Projeto do Hack
                Brasil 2026.
              </p>
            </div>
            <div className="space-y-1 text-xs">
              <p>Pagamentos no Modo Teste da AbacatePay. Personas de demonstração fictícias.</p>
              <p>Avatar 3D: modelo base MPFB/MakeHuman (CC0) e TalkingHead (MIT).</p>
              <p>Todo conteúdo dos avatares é gerado por IA e identificado como publicidade.</p>
            </div>
          </div>
        </footer>
      </body>
    </html>
  );
}
