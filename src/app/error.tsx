"use client";

import Link from "next/link";

/** Página de erro: algo falhou no servidor; o visitante pode tentar de novo. */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
      <h1 className="text-3xl font-black tracking-tight">Algo saiu do ar por um instante</h1>
      <p className="text-muted">Tente de novo em alguns segundos. Se continuar, volte para a vitrine.</p>
      <div className="flex gap-2">
        <button type="button" onClick={reset} className="bg-brand rounded-full px-5 py-2.5 font-semibold text-white">
          Tentar de novo
        </button>
        <Link href="/" className="rounded-full bg-white px-5 py-2.5 font-semibold ring-1 ring-black/10">
          Vitrine
        </Link>
      </div>
    </main>
  );
}
