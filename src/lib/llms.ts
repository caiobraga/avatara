import type { Creator } from "@/db/schema";
import { formatBRL, splitAmount } from "./money";
import { AI_DISCLOSURE, FORBIDDEN_CATEGORIES } from "./script-schema";
import { SELF_USE_PRICE_CENTS } from "./self-use";
import { SITE_DESCRIPTION, SITE_NAME, snippet } from "./site";

/**
 * O /llms.txt e o /llms-full.txt (formato de https://llmstxt.org): o site em
 * markdown para IAs e avaliadores. Só funções puras sobre dados simples; as
 * rotas leem o D1 e chamam daqui. Texto do criador passa sempre por mdText.
 */

/** O que os arquivos mostram de cada criador: os mesmos campos da página /avatares/[id]. */
export type LlmsCreator = Pick<
  Creator,
  "id" | "name" | "handle" | "bio" | "niches" | "voiceStyle" | "priceCents" | "blockedCategories" | "autoApprove" | "demo"
>;

export interface LlmsInput {
  /** Base das URLs absolutas (siteUrl()). */
  site: URL;
  /** Criadores com licença ativa, na ordem da vitrine. */
  creators: LlmsCreator[];
  /** Taxa da plataforma em pontos-base (platformFeeBps()). */
  feeBps: number;
}

/**
 * Texto livre numa linha de markdown: junta as linhas e escapa o que mudaria a
 * estrutura (link, ênfase, código, título, HTML). Um nome com "]" ou "_" não
 * quebra a lista.
 */
export function mdText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_[\]<>#|~]/g, (ch) => `\\${ch}`);
}

/** Preço sem o espaço não separável do Intl ("R$ 149,00"), mais fácil de ler e de buscar. */
function price(cents: number): string {
  return formatBRL(cents).replace(/ /g, " ");
}

function url(site: URL, path: string): string {
  return new URL(path, site).toString();
}

const profilePath = (c: LlmsCreator) => `/avatares/${encodeURIComponent(c.id)}`;
const livePath = (c: LlmsCreator) => `/ao-vivo/${encodeURIComponent(c.id)}`;

/** Parte do criador em porcentagem, no formato brasileiro (2000 pb -> "80"). */
function creatorPercent(feeBps: number): string {
  return ((10_000 - feeBps) / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

function link(name: string, href: string, note?: string): string {
  return `- [${mdText(name)}](${href})${note ? `: ${note}` : ""}`;
}

function header(feeBps: number): string[] {
  const share = creatorPercent(feeBps);
  return [
    `# ${SITE_NAME}`,
    "",
    `> ${SITE_DESCRIPTION} Para o público, uma sala ao vivo em português; para lojistas, vídeos de produto com o avatar; para criadores, uma renda por cada uso, com consentimento e aprovação.`,
    "",
    "O criador licencia o próprio avatar de IA (rosto e voz) com um vídeo de consentimento gravado no navegador. Só depois desse vídeo o avatar entra na vitrine. O criador pode pausar ou revogar a licença quando quiser.",
    "",
    "Na sala ao vivo, o público conversa com o avatar por texto ou microfone, em português do Brasil. O avatar responde no jeito do criador, com legenda, e mostra o cartão do produto na hora. Ele só fala o que está no anúncio.",
    "",
    "Lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam vídeos verticais de produto. A IA escreve o roteiro no estilo do criador e barra produtos proibidos e promessas enganosas. O criador aprova cada roteiro, ou pré-aprova os que passam na revisão.",
    "",
    `O pagamento é por Pix, em reais. O criador define o preço e recebe ${share}% de cada vídeo. Ele também pode pedir vídeos do próprio avatar por ${price(SELF_USE_PRICE_CENTS)} cada (ou o preço dele, se for menor), sem repasse e sem aprovação.`,
    "",
    `Todo vídeo e toda live levam o selo "Avatar de IA" e #publi (a legenda termina com "${AI_DISCLOSURE}"), como pede o guia de influenciadores do CONAR. O consentimento segue a LGPD: termos específicos para rosto e voz, que são dado biométrico.`,
    "",
  ];
}

function mainPages(site: URL): string[] {
  return [
    "## Páginas principais",
    "",
    link("Início", url(site, "/"), "vitrine dos avatares de IA, por nicho, com a sala ao vivo e os vídeos de produto"),
    link(
      "Licencie o seu avatar",
      url(site, "/criador/novo"),
      "cadastro do criador, com o preço, o que ele não divulga e o vídeo de consentimento",
    ),
    "",
  ];
}

function creatorNote(c: LlmsCreator): string {
  const niches = c.niches.length ? `${mdText(c.niches.join(", "))}. ` : "";
  const bio = mdText(snippet(c.bio, 140));
  const end = /[.!?…]$/.test(bio) ? "" : ".";
  return `${niches}${bio}${end} Vídeo de produto por ${price(c.priceCents)}.`;
}

function creatorLists(site: URL, creators: LlmsCreator[]): string[] {
  if (!creators.length) return [];
  return [
    "## Avatares",
    "",
    ...creators.map((c) => link(`${c.name} (${c.handle})`, url(site, profilePath(c)), creatorNote(c))),
    "",
    "## Salas ao vivo",
    "",
    ...creators.map((c) =>
      link(
        `Ao vivo com ${c.name}`,
        url(site, livePath(c)),
        `converse em português, por texto ou voz, com o avatar de IA de ${mdText(c.name)} e veja os produtos na tela`,
      ),
    ),
    "",
  ];
}

function optional(site: URL, full: boolean): string[] {
  return [
    "## Optional",
    "",
    full
      ? link("llms.txt", url(site, "/llms.txt"), "a versão curta deste arquivo")
      : link("llms-full.txt", url(site, "/llms-full.txt"), "este arquivo com a bio, o nicho, o preço e as regras de cada avatar, como funciona e perguntas frequentes"),
    link("Mapa do site", url(site, "/sitemap.xml"), "todas as páginas públicas, em XML"),
    "",
  ];
}

/** /llms.txt: resumo, fatos e a lista de páginas com links absolutos. */
export function buildLlmsTxt({ site, creators, feeBps }: LlmsInput): string {
  return [...header(feeBps), ...mainPages(site), ...creatorLists(site, creators), ...optional(site, false)].join("\n");
}

function howItWorks(feeBps: number): string[] {
  const share = creatorPercent(feeBps);
  return [
    "## Como funciona",
    "",
    "### Para o público",
    "",
    "- Abra a sala ao vivo de um avatar e converse por texto ou microfone, em português.",
    "- O avatar tem rosto e voz em tempo real e responde frase a frase, com legenda.",
    "- O cartão do produto aparece na hora, com o botão de compra na loja.",
    "- Sem vídeo em tempo real, a sala segue com o vídeo parado da mesma pessoa, voz do aparelho e legenda.",
    "",
    "### Para lojistas",
    "",
    "- Escolha um avatar e descreva o produto (TikTok Shop, Shopee, Mercado Livre ou outra loja).",
    "- A IA escreve o roteiro no jeito do criador, com gancho de 3 segundos, legenda e hashtags. Você vê o roteiro antes de pagar.",
    "- A revisão barra categorias proibidas e promessas enganosas.",
    "- Pague por Pix. O criador aprova o roteiro (ou já pré-aprovou), e o vídeo vertical 9:16 fica pronto para as lojas.",
    "",
    "### Para criadores",
    "",
    "- Cadastre-se, defina o preço por vídeo e o que você não divulga.",
    "- Grave no navegador o vídeo de consentimento, de 20 a 75 segundos: leia o seu nome, a autorização e um código aleatório, e depois fale um texto de produto do seu jeito.",
    "- O link do vídeo vale uma vez e por 24 horas, e abre no celular por QR code.",
    "- A fala é conferida automaticamente. Uma imagem do vídeo vira o avatar ao vivo, e o mesmo vídeo treina o gêmeo digital com a voz clonada para os vídeos de produto.",
    `- Aprove ou recuse roteiros, veja os ganhos (${share}% de cada vídeo, no Pix), pause ou revogue a licença no painel.`,
    "",
  ];
}

function creatorDetails(site: URL, c: LlmsCreator, feeBps: number): string[] {
  const { creatorShareCents } = splitAmount(c.priceCents, feeBps);
  const blocked = c.blockedCategories.map(mdText);
  return [
    `### ${mdText(c.name)} (${mdText(c.handle)})`,
    "",
    `- Perfil: ${url(site, profilePath(c))}`,
    `- Sala ao vivo: ${url(site, livePath(c))}`,
    `- Bio: ${mdText(c.bio)}`,
    ...(c.niches.length ? [`- Nichos: ${mdText(c.niches.join(", "))}`] : []),
    `- Jeito de falar: ${mdText(c.voiceStyle)}`,
    `- Preço por vídeo: ${price(c.priceCents)} (${price(creatorShareCents)} vão para o criador), pago por Pix`,
    `- Aprovação: ${c.autoApprove ? "pré-aprova os roteiros que passam na revisão" : "aprova cada roteiro antes do vídeo sair"}`,
    `- Não divulga: ${[...blocked, "nada das categorias proibidas para todos"].join("; ")}`,
    ...(c.demo
      ? ["- Persona de demonstração: nome e estilo são fictícios; o rosto e a voz são de um avatar de banco licenciado pela Anam."]
      : []),
    "",
  ];
}

function creatorSection(site: URL, creators: LlmsCreator[], feeBps: number): string[] {
  if (!creators.length) return [];
  return ["## Avatares", "", ...creators.flatMap((c) => creatorDetails(site, c, feeBps))];
}

function rules(): string[] {
  return [
    "## Regras para todos os avatares",
    "",
    "Nenhum avatar divulga, como nas regras de anúncio das plataformas:",
    "",
    ...FORBIDDEN_CATEGORIES.map((f) => `- ${f}`),
    "",
  ];
}

function faq(feeBps: number): string[] {
  const share = creatorPercent(feeBps);
  const qa: [string, string][] = [
    [
      "O avatar é a pessoa de verdade?",
      'Não. É um avatar de IA, licenciado pelo criador, e sempre aparece com o selo "Avatar de IA" e #publi. Tudo o que o avatar fala fica registrado.',
    ],
    [
      "Como o criador autoriza o uso do rosto e da voz?",
      "Com um vídeo de consentimento gravado pela própria pessoa, que lê o nome, a autorização e um código aleatório. O avatar só entra na vitrine depois que a fala é conferida.",
    ],
    [
      "Quanto o criador recebe?",
      `O criador define o preço por vídeo e recebe ${share}% de cada um, no Pix. Nos vídeos do próprio avatar (${price(SELF_USE_PRICE_CENTS)} cada, ou o preço dele, se for menor), não há repasse nem aprovação.`,
    ],
    [
      "Como o lojista paga?",
      "Por Pix, em reais. O preço aparece na moeda local, com o câmbio do dia, mas a cobrança é sempre em reais. Na demonstração pública, o Pix usa o Modo Teste da AbacatePay: nada é cobrado.",
    ],
    [
      "O que o avatar não divulga?",
      "Nada das categorias proibidas para todos, nem o que o criador bloqueou. A revisão por IA também tira promessas enganosas do roteiro.",
    ],
    [
      "Por que a live é no Avatara e não no TikTok?",
      "O TikTok Shop não aceita voz de IA em LIVE. Por isso a sala ao vivo é no Avatara, e para as lojas vão vídeos identificados.",
    ],
    [
      "O criador pode desistir?",
      "Sim. Ele pode pausar a licença com um clique ou revogá-la. Revogar apaga o rosto e a voz clonada e recusa os pedidos pendentes.",
    ],
    [
      "Como fica a LGPD?",
      "Rosto e voz são dado biométrico. O criador aceita termos específicos para eles, com data e versão registradas, e pode revogar quando quiser.",
    ],
    [
      "Quem são os avatares de demonstração?",
      "Personas fictícias (nome e estilo), com rosto e voz de avatares de banco licenciados pela Anam.",
    ],
  ];
  return ["## Perguntas frequentes", "", ...qa.flatMap(([q, a]) => [`### ${q}`, "", a, ""])];
}

/** /llms-full.txt: o mesmo resumo e, por inteiro, cada avatar, como funciona e perguntas frequentes. */
export function buildLlmsFullTxt({ site, creators, feeBps }: LlmsInput): string {
  return [
    ...header(feeBps),
    ...mainPages(site),
    ...howItWorks(feeBps),
    ...creatorSection(site, creators, feeBps),
    ...rules(),
    ...faq(feeBps),
    ...optional(site, true),
  ].join("\n");
}

/**
 * Cabeçalhos das duas rotas: texto em UTF-8 (text/plain abre no navegador; o
 * conteúdo é markdown), com cache curto no navegador e maior na borda.
 */
export const LLMS_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "public, max-age=300, s-maxage=3600",
} as const;
