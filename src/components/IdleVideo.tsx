"use client";

import { useEffect, useState } from "react";

/** Tela larga e sem "menos movimento": só então o vídeo vale o download. */
const WIDE_AND_MOVING = "(min-width: 768px) and (prefers-reduced-motion: no-preference)";

/**
 * Vídeo parado do avatar (cerca de 1,5 MB), por cima do retrato. Entra só depois
 * do load da página, para não disputar banda com o retrato, que é o maior
 * elemento da tela. No celular, com "menos movimento" ou com economia de dados,
 * não entra: fica o retrato que está embaixo.
 */
export function IdleVideo({ src, poster, className = "" }: { src: string; poster: string; className?: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData || !window.matchMedia(WIDE_AND_MOVING).matches) return;
    const start = () => setShow(true);
    if (document.readyState === "complete") {
      const t = window.setTimeout(start, 0);
      return () => window.clearTimeout(t);
    }
    window.addEventListener("load", start, { once: true });
    return () => window.removeEventListener("load", start);
  }, []);
  if (!show) return null;
  // decorativo: o nome do avatar já está na página
  return <video aria-hidden src={src} poster={poster} autoPlay muted loop playsInline className={className} />;
}
