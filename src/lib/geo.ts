/**
 * Os fatos do Avatara para buscadores e IAs generativas (GEO): o resumo do
 * produto e as perguntas frequentes. A home mostra as perguntas na tela, o
 * JSON-LD (FAQPage) e o /llms.txt usam o mesmo texto, então os três nunca se
 * contradizem. Cada fato vem do README e do código (lib/pricing.ts,
 * lib/providers.ts): mude aqui quando a regra mudar. Os preços são lidos na
 * hora (o minuto de plataforma vem do ambiente), então chame no servidor.
 */
import { formatBRL } from "./money";
import { DEFAULT_LICENSE_MINUTE_CENTS, FREE_SELF_MINUTES_PER_MONTH, LICENSE_MINUTE_MAX_CENTS, LICENSE_MINUTE_MIN_CENTS, platformMinuteCents } from "./pricing";

/** Uma frase: o que é o Avatara. */
export const SITE_TAGLINE = "Live commerce com avatares de IA de criadores";

/** O parágrafo que abre o llms.txt e descreve a organização no JSON-LD. */
export const SITE_SUMMARY =
  "O Avatara é um marketplace brasileiro de live commerce em que criadores de conteúdo licenciam o próprio avatar de IA (rosto e voz). O público conversa ao vivo, em português, com o avatar realista, e lojistas do TikTok Shop, da Shopee e do Mercado Livre contratam vídeos de produto e lives. Cada vídeo ou live que uma loja contrata é aprovado pelo criador, identificado como IA (#publi) e pago por Pix, cartão ou boleto.";

export interface Faq {
  question: string;
  answer: string;
}

/** As perguntas frequentes, com os preços do ambiente atual. */
export function siteFaqs(): Faq[] {
  const platform = formatBRL(platformMinuteCents());
  const licenseMin = formatBRL(LICENSE_MINUTE_MIN_CENTS);
  const licenseMax = formatBRL(LICENSE_MINUTE_MAX_CENTS);
  const example = formatBRL(DEFAULT_LICENSE_MINUTE_CENTS);
  const exampleTotal = formatBRL(platformMinuteCents() + DEFAULT_LICENSE_MINUTE_CENTS);
  return [
    {
      question: "O que é o Avatara?",
      answer:
        "É um marketplace de live commerce com avatares de IA de criadores. O criador licencia o próprio avatar (rosto e voz) e define o preço. O público conversa ao vivo com o avatar em português, e lojas do TikTok Shop, da Shopee e do Mercado Livre contratam vídeos de produto com ele.",
    },
    {
      question: "Quanto custa um vídeo com um avatar?",
      answer: `A cobrança é por minuto de vídeo, gravado ou ao vivo. Quem contrata paga o minuto de plataforma (a partir de ${platform}, no avatar de rosto e ombros) mais a licença de imagem que o criador define, de ${licenseMin} a ${licenseMax} por minuto. Exemplo: com a licença de ${example}, o minuto sai por ${exampleTotal}. O tempo é arredondado para cima: um vídeo de até 1 minuto conta como 1 minuto.`,
    },
    {
      question: "Quanto o criador recebe?",
      answer:
        "O criador recebe a licença inteira, sem corte. A plataforma fica só com o minuto de plataforma, que cobre o custo do avatar e da IA. O valor da licença é definido pelo próprio criador.",
    },
    {
      question: "Como o criador autoriza o uso do rosto e da voz?",
      answer:
        "Com um vídeo de consentimento gravado no navegador, de 20 a 75 segundos: a pessoa lê o nome, a autorização e um código aleatório. O consentimento é específico para rosto e voz (dado biométrico, LGPD). O criador pode pausar a licença ou revogar: revogar apaga o rosto e recusa os pedidos pendentes.",
    },
    {
      question: "Quem aprova o que o avatar fala?",
      answer:
        "O criador. Ele aprova cada roteiro, um a um, ou pré-aprova os roteiros que passam na revisão automática. A revisão por IA barra categorias proibidas, promessas enganosas e os produtos que o criador não divulga.",
    },
    {
      question: "O conteúdo é identificado como feito por IA?",
      answer:
        "Sim. Todo vídeo leva o selo “Avatar de IA · #publi”, como pede o guia de influenciadores do CONAR, e tudo o que o avatar fala fica registrado.",
    },
    {
      question: "Como é o pagamento?",
      answer:
        "Em reais, por Pix, cartão de crédito (em até 12x) ou boleto, pela AbacatePay. O preço também aparece na moeda local do visitante, como valor aproximado pelo câmbio do dia. Hoje os pagamentos rodam no Modo Teste da AbacatePay: nada é cobrado de verdade.",
    },
    {
      question: "O criador pode usar o próprio avatar?",
      answer: `Sim. No uso próprio, o criador paga só o minuto de plataforma, sem licença e sem aprovação, e tem ${FREE_SELF_MINUTES_PER_MONTH} minutos grátis por mês.`,
    },
    {
      question: "Os avatares da vitrine são pessoas reais?",
      answer:
        "Os oito avatares de demonstração (Lu Beleza, Rafa Tech, Nina Casa e outros) são personas fictícias, com rostos do catálogo da Anam, licenciados para demonstração. Os avatares de criadores reais passam pelo vídeo de consentimento.",
    },
  ];
}
