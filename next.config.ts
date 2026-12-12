import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

/*
 * Hospedagem: Cloudflare Workers via OpenNext. cacheComponents e
 * partialPrefetching ficam desligados: ainda têm bugs abertos no adaptador
 * (opennextjs-cloudflare #1225, #1518). As páginas seguem fazendo streaming
 * das partes em <Suspense>.
 */
const nextConfig: NextConfig = {
  // Sem o cabeçalho x-powered-by: não diz a quem vê de fora qual framework roda.
  poweredByHeader: false,
  // GEO: o <head> (canonical, descrição, Open Graph) sai completo para todo visitante, sem
  // streaming de metadados. A lista padrão do Next não tem GPTBot, ClaudeBot, PerplexityBot nem
  // o Firecrawl, que não rodam JS. Só as páginas com generateMetadata esperam a consulta (uma, em cache).
  htmlLimitedBots: /.*/,
  // 10 MB no corpo; a action recusa foto acima de 4,5 MB (limite da Anam) com mensagem no formulário.
  experimental: { serverActions: { bodySizeLimit: "10mb" } },
  // Cabeçalhos de segurança em todas as páginas (o public/_headers só vale para os assets).
  // Câmera e microfone em `self`: o vídeo do avatar é gravado no navegador e a sala ao vivo
  // usa SpeechRecognition. Sem CSP completa (script-src) por enquanto, para não quebrar o SDK da Anam.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

// No `next dev`, dá acesso aos bindings locais (D1 e R2 em .wrangler/state).
// O binding AI (Workers AI) é sempre remoto e pede login na Cloudflare. Fora do
// `next dev` (o `next build` do CI, sem CLOUDFLARE_API_TOKEN), os bindings remotos
// ficam desligados: nenhuma página fala com a Workers AI no build.
initOpenNextCloudflareForDev({ remoteBindings: process.env.NODE_ENV === "development" });
