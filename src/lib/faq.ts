import { formatBRL } from "./money";
import { PERSONAS } from "./personas";
import { SELF_USE_PRICE_CENTS } from "./self-use";
import { absoluteUrl } from "./site";

/**
 * Textos da home que respondem o que mais se pergunta sobre o Avatara: os
 * passos de "Como funciona" e as perguntas frequentes. Ficam em texto visível
 * na página e no JSON-LD (FAQPage), com a mesma fonte para os dois.
 * Todo fato aqui vem do código: preços, repasse, limites e integrações.
 */

/** Preço mínimo por vídeo que o criador pode cobrar (o mesmo teto de src/app/actions.ts). */
export const MIN_VIDEO_PRICE_CENTS = 1000;

/** Parte do criador em cada vídeo, em %: a taxa padrão da plataforma é 20% (PLATFORM_FEE_BPS 2000). */
export const CREATOR_SHARE_PERCENT = 80;

/** Duração máxima de uma sessão ao vivo, em minutos (300 s em src/lib/anam.ts). */
export const LIVE_SESSION_MAX_MINUTES = 5;

/** Faixa de preço por vídeo dos avatares de demonstração, em centavos. */
export function demoPriceRange(): { min: number; max: number } {
  const prices = PERSONAS.map((p) => p.priceCents);
  return { min: Math.min(...prices), max: Math.max(...prices) };
}

export interface Step {
  title: string;
  text: string;
}

/** "Como funciona", em quatro passos, do licenciamento ao repasse. */
export const HOW_IT_WORKS: Step[] = [
  {
    title: "O criador licencia o avatar",
    text: "Grava no navegador um vídeo de consentimento, de 20 a 75 segundos, e define o preço por vídeo e o que não divulga.",
  },
  {
    title: "O público conversa ao vivo",
    text: "Na sala do Avatara, o avatar responde por texto ou voz, em português, no jeito do criador, e mostra o produto na tela.",
  },
  {
    title: "O lojista contrata um vídeo",
    text: "Descreve o produto, a IA escreve o roteiro no estilo do criador e barra o que é proibido, e o pagamento é no Pix.",
  },
  {
    title: "O criador aprova e recebe",
    text: `Com o roteiro aprovado, o vídeo vertical fica pronto para as lojas, e ${CREATOR_SHARE_PERCENT}% do valor vai para o criador no Pix.`,
  },
];

export interface FaqItem {
  question: string;
  answer: string;
}

const demo = demoPriceRange();

export const FAQ: FaqItem[] = [
  {
    question: "O que é o Avatara?",
    answer:
      "O Avatara é um marketplace de live commerce com avatares de criadores. O criador licencia o próprio avatar de IA, o público conversa com ele ao vivo, em português, e lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam vídeos de produto. Cada uso é aprovado pelo criador, identificado como IA e pago no Pix.",
  },
  {
    question: "Para quem é o Avatara?",
    answer:
      "Para criadores de conteúdo que querem ganhar com o próprio rosto e a própria voz sem gravar cada vídeo; para lojistas do TikTok Shop, da Shopee e do Mercado Livre que precisam de vídeos de produto; e para o público, que entra numa live pelo navegador, sem instalar nada, e tira dúvidas sobre o produto.",
  },
  {
    question: "Como o criador autoriza o uso do rosto e da voz?",
    answer:
      "Com um vídeo de consentimento gravado no navegador, de 20 a 75 segundos: a própria pessoa lê o nome, a autorização e um código aleatório, e depois fala um texto de produto do seu jeito. O link vale uma vez, por 24 horas, e abre no celular por QR code. A IA confere a fala, e o rosto do avatar sai de uma imagem desse mesmo vídeo. O consentimento é específico para rosto e voz, dado biométrico pela LGPD. O criador pode pausar a licença com um clique ou revogá-la: revogar apaga o rosto e a voz clonada e recusa os pedidos pendentes.",
  },
  {
    question: "Como funciona a live com avatar?",
    answer: `Qualquer pessoa entra na sala ao vivo pelo navegador e conversa com o avatar por texto ou pelo microfone. O avatar tem rosto e voz realistas em tempo real e responde em português, no jeito do criador, frase a frase e com legenda. Quando fala de um produto, o cartão com o botão de compra aparece na tela. Ele só fala o que está no anúncio, sem promessa enganosa. Cada sessão dura no máximo ${LIVE_SESSION_MAX_MINUTES} minutos.`,
  },
  {
    question: "Como contratar um vídeo e quanto custa?",
    answer: `Na página do avatar, o lojista descreve o produto. A IA escreve o roteiro no estilo do criador e barra categorias proibidas e promessas enganosas. O pagamento é no Pix; depois o criador aprova o roteiro, ou deixa pré-aprovados os que passam na revisão, e o vídeo vertical 9:16 fica pronto para TikTok Shop, Shopee e Mercado Livre. Cada criador define o próprio preço por vídeo, a partir de ${formatBRL(MIN_VIDEO_PRICE_CENTS)}; os avatares de demonstração cobram de ${formatBRL(demo.min)} a ${formatBRL(demo.max)}. O preço aparece na moeda de quem visita, pelo câmbio do dia, e a cobrança é em reais. Nesta demonstração, o Pix está em Modo Teste e nada é cobrado de verdade.`,
  },
  {
    question: "Quanto o criador recebe?",
    answer: `${CREATOR_SHARE_PERCENT}% do preço de cada vídeo, no Pix; os outros ${100 - CREATOR_SHARE_PERCENT}% são a taxa da plataforma. O criador define o preço, escolhe o que não divulga e acompanha os ganhos no painel. Ele também pode pedir vídeos do próprio avatar por ${formatBRL(SELF_USE_PRICE_CENTS)} cada (ou pelo preço dele, se for menor), sem repasse e sem aprovação.`,
  },
  {
    question: "Como o público sabe que está falando com uma IA?",
    answer:
      "O selo “Avatar de IA” e a marcação #publi ficam na tela o tempo todo, como pede o guia de influenciadores do CONAR, e tudo o que o avatar fala fica registrado. Como o TikTok Shop não aceita voz de IA em LIVE, a sala ao vivo é no Avatara, e para as lojas vão vídeos identificados.",
  },
  {
    question: "Que tecnologia o Avatara usa?",
    answer:
      "Next.js 16 em Cloudflare Workers, com D1 e R2. O Claude Opus 5.5, da Anthropic, conduz a conversa e escreve e revisa os roteiros. A Anam faz o rosto e a voz em tempo real na live, a HeyGen gera os vídeos com o gêmeo digital e a voz clonada do criador, o Whisper (Workers AI) confere o vídeo de consentimento e a AbacatePay processa o Pix.",
  },
];

/** As mesmas perguntas da página como FAQPage (schema.org), para entrar no @graph da home. */
export function faqJsonLd(items: FaqItem[] = FAQ) {
  return {
    "@type": "FAQPage",
    "@id": absoluteUrl("/#perguntas"),
    inLanguage: "pt-BR",
    mainEntity: items.map(({ question, answer }) => ({
      "@type": "Question",
      name: question,
      acceptedAnswer: { "@type": "Answer", text: answer },
    })),
  };
}
