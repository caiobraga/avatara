/**
 * O que os robôs leem (GEO): as regras do robots.txt, as entradas do sitemap e
 * o texto do /llms.txt. Só cálculo, sem banco: as rotas (app/robots.ts,
 * app/sitemap.ts, app/llms.txt) leem o banco na hora e passam os dados para cá.
 */
import type { MetadataRoute } from "next";
import type { Creator } from "@/db/schema";
import type { Faq } from "./geo";

/**
 * As áreas privadas: login, painéis, pedidos, APIs e links com token. "/criador"
 * cobre o painel e as páginas dele; o link de consentimento leva um token na URL.
 */
export const PRIVATE_PATHS = [
  "/api/",
  "/pedidos",
  "/conta",
  "/entrar",
  "/empresa",
  "/live/",
  "/criador",
  "/criador/consentimento/",
] as const;

/** Páginas públicas dentro de uma área privada: licenciar o avatar fica aberto. */
export const PUBLIC_EXCEPTIONS = ["/criador/novo"] as const;

/** Os robôs de IA e de busca, nomeados para deixar claro que são bem-vindos. */
export const NAMED_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "Bingbot",
  "Googlebot",
  "CCBot",
  "meta-externalagent",
  "Amazonbot",
  "DuckAssistBot",
] as const;

/**
 * O robots.txt. Um robô que acha o próprio grupo ignora o grupo "*", então
 * todo grupo leva a mesma lista, montada de um lugar só. Sem "Allow: /" (tudo
 * que não está bloqueado já é permitido): um leitor antigo, que usa a primeira
 * regra que casa em vez da mais longa, liberaria as áreas privadas com ele.
 */
export function robotsFile(sitemapUrl: string): MetadataRoute.Robots {
  const group = (userAgent: string) => ({
    userAgent,
    allow: [...PUBLIC_EXCEPTIONS],
    disallow: [...PRIVATE_PATHS],
  });
  return {
    rules: [group("*"), ...NAMED_CRAWLERS.map(group)],
    sitemap: sitemapUrl,
  };
}

/** Caminho do perfil e da sala ao vivo de um criador, com o id codificado. */
export const creatorPath = (id: string) => `/avatares/${encodeURIComponent(id)}`;
export const livePath = (id: string) => `/ao-vivo/${encodeURIComponent(id)}`;

/**
 * As páginas públicas fixas, na ordem do sitemap e do llms.txt. O lastModified
 * fica de fora: a tabela creators só tem created_at, e inventar data engana o robô.
 */
export const MAIN_PAGES = [
  {
    path: "/",
    title: "Início",
    description: "a vitrine com os avatares de IA dos criadores, como o Avatara funciona e quanto custa.",
    priority: 1,
  },
  {
    path: "/cadastro",
    title: "Criar conta",
    description: "cadastro como criador, para licenciar o próprio avatar, ou como empresa, para pedir vídeos e lives.",
    priority: 0.6,
  },
  {
    path: "/criador/novo",
    title: "Licencie o seu avatar",
    description: "o que o criador ganha e o cadastro do avatar de IA: perfil, preço por minuto, regras e consentimento.",
    priority: 0.7,
  },
] as const;

/** O sitemap: as páginas fixas e, para cada criador da vitrine, o perfil e a sala ao vivo. */
export function sitemapEntries(
  creators: readonly Pick<Creator, "id">[],
  url: (path: string) => string,
): MetadataRoute.Sitemap {
  return [
    ...MAIN_PAGES.map((p) => ({ url: url(p.path), priority: p.priority })),
    ...creators.flatMap((c) => [
      { url: url(creatorPath(c.id)), priority: 0.8 },
      { url: url(livePath(c.id)), priority: 0.6 },
    ]),
  ];
}

/** Tamanho máximo da bio no llms.txt. */
export const BIO_MAX = 200;

/**
 * Texto digitado por alguém, pronto para uma linha de Markdown: caracteres de
 * controle e quebras viram espaço, os espaços se juntam num só (o espaço fixo
 * de "R$ 0,99" fica), o texto longo é cortado (com "…") e os sinais de link,
 * imagem e HTML ([ ] < > ` \) ganham barra. Numa linha só e com o prefixo da
 * lista, um "#" não vira título.
 */
export function inlineText(raw: string, max = Infinity): string {
  let s = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/[^\S\u00a0\u202f]+/g, " ")
    .trim();
  const chars = Array.from(s); // por código, para não partir um emoji
  if (chars.length > max) s = chars.slice(0, max - 1).join("").trimEnd() + "…";
  return s.replace(/[\\[\]<>`]/g, (ch) => "\\" + ch);
}

/** Uma linha da lista de avatares: nome, @, bio curta, perfil e sala ao vivo. */
export function avatarLine(c: Pick<Creator, "id" | "name" | "handle" | "bio" | "demo">, url: (path: string) => string): string {
  const name = inlineText(c.name, 80);
  const handle = inlineText(c.handle, 40);
  const bio = inlineText(c.bio, BIO_MAX);
  const parts = [
    bio,
    `Sala ao vivo: [Ao vivo com ${name}](${url(livePath(c.id))})`,
    c.demo ? "persona fictícia de demonstração" : "",
  ].filter(Boolean);
  return `- [${name} (${handle})](${url(creatorPath(c.id))}): ${parts.join(" · ")}`;
}

export interface LlmsInput {
  name: string;
  summary: string;
  faqs: readonly Faq[];
  /** null quando o banco falhou: o arquivo sai sem a lista de avatares. */
  creators: readonly Pick<Creator, "id" | "name" | "handle" | "bio" | "demo">[] | null;
  url: (path: string) => string;
}

/** O /llms.txt no formato do llmstxt.org: título, resumo e seções com links absolutos. */
export function llmsTxt({ name, summary, faqs, creators, url }: LlmsInput): string {
  const out: string[] = [`# ${name}`, "", `> ${inlineText(summary)}`, ""];

  out.push("## Páginas principais", "");
  for (const p of MAIN_PAGES) out.push(`- [${p.title}](${url(p.path)}): ${p.description}`);
  out.push("");

  if (creators && creators.length > 0) {
    out.push("## Avatares", "");
    for (const c of creators) out.push(avatarLine(c, url));
    out.push("");
  }

  if (faqs.length > 0) {
    out.push("## Perguntas frequentes", "");
    for (const f of faqs) out.push(`### ${inlineText(f.question)}`, "", inlineText(f.answer), "");
  }

  return out.join("\n").trimEnd() + "\n";
}
