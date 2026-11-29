import type { Metadata } from "next";
import Link from "next/link";

/** 404 em português: avatar fora da vitrine, pedido inexistente ou link errado. */
export const metadata: Metadata = { title: "Página não encontrada", robots: { index: false } };

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
      <h1 className="text-3xl font-black tracking-tight">Esta página não existe</h1>
      <p className="text-muted">O avatar ou o pedido pode ter saído do ar.</p>
      <Link href="/" className="bg-brand rounded-full px-5 py-2.5 font-semibold text-white">
        Voltar à vitrine
      </Link>
    </main>
  );
}
