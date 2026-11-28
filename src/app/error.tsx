"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * Página de erro: algo falhou no servidor; o visitante pode tentar de novo.
 * retry() busca o segmento de novo no servidor (reset() só renderizaria de novo
 * o que já falhou).
 */
export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(JSON.stringify({ event: "page.error", digest: error.digest, message: error.message }));
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-4 px-4 py-24 text-center">
      <h1 className="text-3xl font-black tracking-tight">Algo saiu do ar por um instante</h1>
      <p className="text-muted">Tente de novo em alguns segundos. Se continuar, volte para a vitrine.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => retry()} className="bg-brand rounded-full px-5 py-2.5 font-semibold text-white">
          Tentar de novo
        </button>
        <Link href="/" className="rounded-full bg-white px-5 py-2.5 font-semibold ring-1 ring-black/10">
          Vitrine
        </Link>
      </div>
      {error.digest && <p className="text-xs text-muted">Código: {error.digest}</p>}
    </main>
  );
}
