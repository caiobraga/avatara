import type { MetadataRoute } from "next";
import { absoluteUrl } from "@/lib/site";

/**
 * robots.txt: buscadores leem o site todo, menos a API e os links de
 * consentimento (o token está na URL). Pedidos e painel do criador ficam
 * fora do índice pela meta `noindex` deles, que o buscador precisa poder ler.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/criador/consentimento/"] },
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
