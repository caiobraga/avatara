import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

/*
 * Hospedagem: Cloudflare Workers via OpenNext. cacheComponents e
 * partialPrefetching ficam desligados: ainda têm bugs abertos no adaptador
 * (opennextjs-cloudflare #1225, #1518). As páginas seguem fazendo streaming
 * das partes em <Suspense>.
 */
const nextConfig: NextConfig = {
  // O cadastro de criador envia a foto (até 4,5 MB, limite da Anam).
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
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
initOpenNextCloudflareForDev();
