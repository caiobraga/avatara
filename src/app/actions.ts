"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { canManageCreator, rememberCreator } from "@/app/criador/access";
import { MARKETPLACES, type Marketplace } from "@/db/schema";
import { AbacatePayError } from "@/lib/abacatepay";
import { AnamError, anamConfigured, createAvatarFromPhoto, defaultVoice } from "@/lib/anam";
import { normalizeBlocked } from "@/lib/blocked";
import { isCurrency, type Currency } from "@/lib/currency";
import { callerKey, QuotaError, refundQuota, takeQuota } from "@/lib/guard";
import { defaultHeygenVoice, HeyGenError } from "@/lib/heygen";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import {
  approveOrder,
  createCreator,
  createOrder,
  getCreator,
  getOrder,
  getOrderStatus,
  isHandleTaken,
  regenerateScript,
  rejectOrder,
  ScriptRejectedError,
  simulateOrderPayment,
  syncOrder,
  UnavailableError,
  updateCreatorSettings,
} from "@/lib/market";
import { copyAvatarMedia } from "@/lib/media";
import { parseBRLToCents } from "@/lib/money";
import { isNiche } from "@/lib/personas";
import { CURRENCY_COOKIE } from "@/lib/region";
import { ScriptConfigError, ScriptRetryError } from "@/lib/script";
import { myOrderIds, rememberOrder } from "@/lib/visitor";

export type FormState = { error?: string; ok?: string } | null;

const MIN_PRICE_CENTS = 1000;
/** Teto de preço (R$ 100.000,00): acima disso é erro de digitação, não preço. */
const MAX_PRICE_CENTS = 100_000_00;
const MAX_PHOTO_BYTES = 4_500_000; // limite da Anam
const ORDER_CHANGED = "Este pedido já mudou de etapa. Recarregue a página.";
/** "Já paguei" consulta a AbacatePay no máximo a cada 3 s por pedido: menos que o intervalo da página. */
const SYNC_PAYMENT_INTERVAL_MS = 3_000;

/**
 * Recusa que a própria action decide (permissão, etapa do pedido). A mensagem
 * é para a tela. Não é exportada: um arquivo "use server" só exporta actions.
 */
class ActionError extends Error {}

/** Só mensagens que fomos nós que escrevemos chegam à tela; o resto vira uma genérica. */
function errorMessage(err: unknown, fallback: string): string {
  if (
    err instanceof ActionError ||
    err instanceof QuotaError ||
    err instanceof ScriptConfigError ||
    err instanceof ScriptRetryError ||
    err instanceof ScriptRejectedError ||
    err instanceof UnavailableError ||
    err instanceof AbacatePayError ||
    err instanceof HeyGenError
  ) {
    return err.message;
  }
  return fallback;
}

/** "Não divulgo": o formulário manda uma categoria por campo `blocked`. */
const parseBlocked = (formData: FormData) => normalizeBlocked(formData.getAll("blocked"));

const isHttps = (url: string) => /^https:\/\//.test(url);

/** O vendedor contrata um vídeo: a IA escreve o roteiro e o pedido vai para o Pix. */
export async function createOrderAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const marketplace = get("marketplace") as Marketplace;
  const priceText = get("productPrice");
  const parsedPrice = priceText ? parseBRLToCents(priceText) : null;
  const productPriceCents = parsedPrice && parsedPrice <= MAX_PRICE_CENTS ? parsedPrice : null;

  if (get("sellerName").length < 2) return { error: "Diga o seu nome ou o da sua loja." };
  if (!MARKETPLACES.includes(marketplace)) return { error: "Escolha onde o produto é vendido." };
  if (get("productName").length < 2) return { error: "Qual é o produto?" };
  if (priceText && !productPriceCents) return { error: "Preço do produto inválido." };
  if (get("productDetails").length < 20) {
    return { error: "Conte um pouco mais do produto (pelo menos uma frase)." };
  }
  // O link vai para o roteiro da IA: só uma URL https de verdade, nada de texto livre depois dela.
  const url = get("productUrl");
  let productUrl: string | null = null;
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return { error: "Link inválido." };
    }
    if (parsed.protocol !== "https:" || /\s/.test(url)) return { error: "O link precisa começar com https://" };
    productUrl = parsed.href.slice(0, 500);
  }

  let id: string;
  try {
    id = await createOrder({
      creatorId: get("creatorId"),
      sellerName: get("sellerName").slice(0, 80),
      marketplace,
      productName: get("productName").slice(0, 120),
      productUrl,
      productPriceCents,
      productDetails: get("productDetails").slice(0, 3000),
    });
  } catch (err) {
    console.error(JSON.stringify({ event: "order.create_failed", error: String(err) }));
    return { error: errorMessage(err, "Não deu para criar o pedido agora. Tente de novo em instantes.") };
  }
  await rememberOrder(id);
  redirect(`/pedidos/${id}`);
}

/**
 * Roda a ação e devolve o resultado para a tela; erro que não é nosso vai para o log.
 * Se `fn` devolver um texto, ele substitui a mensagem `ok`.
 */
async function run(fn: () => Promise<string | void>, ok: string, fallback: string): Promise<FormState> {
  let msg: string | void;
  try {
    msg = await fn();
  } catch (err) {
    if (!(err instanceof ActionError)) {
      console.error(JSON.stringify({ event: "action.failed", error: String(err) }));
    }
    return { error: errorMessage(err, fallback) };
  }
  refresh();
  return { ok: msg || ok };
}

/** Só o navegador que fez o pedido mexe no Pix e no roteiro dele. */
async function requireOwnOrder(orderId: string): Promise<void> {
  if (!(await myOrderIds()).includes(orderId)) throw new ActionError("Este pedido não é deste navegador.");
}

async function requireOrder(orderId: string) {
  const order = await getOrder(orderId);
  if (!order) throw new ActionError("Pedido não encontrado.");
  return order;
}

export async function regenerateScriptAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      await requireOwnOrder(orderId);
      // false: o pedido saiu de "aguardando pagamento" antes do roteiro novo ser gravado.
      if (!(await regenerateScript(orderId))) throw new ActionError(ORDER_CHANGED);
    },
    "Roteiro novo pronto.",
    "Não deu para refazer o roteiro.",
  );
}

export async function simulatePaymentAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      await requireOwnOrder(orderId);
      await simulateOrderPayment(orderId);
    },
    "Pagamento simulado.",
    "Não deu para simular.",
  );
}

/**
 * "Já paguei": consulta o Pix e diz ao vendedor se ele já caiu. Cliques seguidos
 * não viram uma consulta cada na AbacatePay: syncOrder respeita o intervalo entre
 * consultas do pedido e, dentro dele, só o status gravado é lido.
 */
export async function syncPaymentAction(orderId: string): Promise<FormState> {
  const paid = "Pagamento confirmado!";
  return run(
    async () => {
      await requireOwnOrder(orderId);
      await syncOrder(orderId, SYNC_PAYMENT_INTERVAL_MS);
      const status = await getOrderStatus(orderId);
      return status === "awaiting_payment"
        ? "Ainda não recebemos o Pix. Ele costuma cair em segundos; esta página atualiza sozinha."
        : paid;
    },
    paid,
    "Não deu para consultar.",
  );
}

/** O criador aprova o roteiro. Quem fez o pedido só pode tentar de novo um vídeo que falhou. */
export async function approveOrderAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      const order = await requireOrder(orderId);
      const allowed =
        (await canManageCreator(order.creator)) ||
        (order.status === "failed" && (await myOrderIds()).includes(orderId));
      if (!allowed) throw new ActionError("Só o criador deste avatar pode aprovar.");
      if (order.status !== "awaiting_creator" && order.status !== "failed") throw new ActionError(ORDER_CHANGED);
      if (!order.creator.licenseActive) throw new ActionError("O criador pausou a licença deste avatar.");
      // Quem clicou paga a cota de vídeo do IP dele.
      const outcome = await approveOrder(orderId, await callerKey());
      if (outcome === "unchanged") throw new ActionError(ORDER_CHANGED);
      if (outcome !== "started") {
        // O pedido foi para "failed" (ou não pode gerar vídeo): run() só atualiza a tela no sucesso.
        refresh();
        throw new ActionError(outcome.failed);
      }
    },
    "Aprovado: o vídeo está sendo gerado.",
    "Não deu para aprovar.",
  );
}

export async function rejectOrderAction(orderId: string, reason: string): Promise<FormState> {
  return run(
    async () => {
      const order = await requireOrder(orderId);
      if (!(await canManageCreator(order.creator))) throw new ActionError("Só o criador deste avatar pode recusar.");
      if (order.status !== "awaiting_creator") throw new ActionError(ORDER_CHANGED);
      if (!(await rejectOrder(orderId, reason.slice(0, 300)))) throw new ActionError(ORDER_CHANGED);
    },
    "Recusado.",
    "Não deu para recusar.",
  );
}

/**
 * Cadastro de criador, com os três consentimentos explícitos. Com a Anam
 * configurada, a foto do próprio criador vira um avatar realista em tempo real.
 */
export async function createCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const niches = formData.getAll("niches").map(String).filter(isNiche);
  const price = parseBRLToCents(get("price"));
  const consents = ["consentImage", "consentApproval", "consentLabel"].every((k) => formData.get(k) === "on");
  const gender: "F" | "M" = get("gender") === "M" ? "M" : "F";
  const photo = formData.get("photo");
  const hasPhoto = photo instanceof Blob && photo.size > 0;
  const realistic = anamConfigured();
  // No modo realista o rosto é só a foto que passou pelo consentimento: o que vier
  // do cliente para os looks da HeyGen é ignorado.
  const lookId = realistic ? "" : get("heygenAvatarId");
  const lookImage = get("lookImageUrl");
  const photoUrl = realistic ? "" : get("imageUrl");

  if (get("name").length < 2) return { error: "Qual é o seu nome de criador?" };
  // O nome entra no prompt da sala ao vivo: só letras, números e pontuação simples.
  if (!/^[\p{L}\p{M}\p{N} .'&-]{2,60}$/u.test(get("name"))) {
    return { error: "Use só letras, números e pontuação simples no nome." };
  }
  if (!/^@?[\w.]{2,30}$/.test(get("handle"))) return { error: "Use um @ válido, sem espaços." };
  if (niches.length === 0) return { error: "Escolha pelo menos um nicho." };
  if (!price || price < MIN_PRICE_CENTS) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  if (price > MAX_PRICE_CENTS) return { error: "O preço máximo por vídeo é R$ 100.000,00." };
  if (get("voiceStyle").length < 10) return { error: "Descreva o seu jeito de falar." };
  if (realistic) {
    if (!hasPhoto) return { error: "Envie uma foto sua, de frente, para criar o seu avatar." };
    if (photo.size > MAX_PHOTO_BYTES) return { error: "A foto precisa ter até 4,5 MB." };
    if (!/^image\/(jpeg|png|webp)$/.test(photo.type)) return { error: "Envie a foto em JPG, PNG ou WebP." };
  } else if (!lookId && !isHttps(photoUrl)) {
    return { error: "Escolha um avatar ou informe o link https da sua foto." };
  }
  if (!consents) return { error: "Para entrar na vitrine, aceite os três termos." };

  // Em minúsculas: o índice único do @ não diferencia "@Lu" de "@lu" sozinho.
  const handle = `@${get("handle").replace(/^@/, "").toLowerCase()}`;
  const name = get("name").slice(0, 60);

  // Antes da Anam: cada avatar criado lá é pago, e um @ repetido faria o cadastro falhar depois.
  try {
    if (await isHandleTaken(handle)) return { error: "Esse @ já está no Avatara." };
  } catch (err) {
    console.error(JSON.stringify({ event: "creator.handle_check_failed", error: String(err) }));
    return { error: "Não deu para cadastrar agora. Tente de novo." };
  }

  // A foto do próprio criador vira o avatar realista dele (com o consentimento acima).
  let anamAvatarId: string | null = null;
  let anamVoiceId: string | null = null;
  let portrait: string | null = null;
  let idleVideo: string | null = null;
  if (realistic && hasPhoto) {
    // A voz vem antes da cota: sem ela não há avatar, e nada é pago na Anam.
    anamVoiceId = await defaultVoice(gender);
    if (!anamVoiceId) return { error: "Não deu para criar o avatar agora. Tente de novo em alguns minutos." };
    // Cada avatar novo é pago na Anam: há um teto por dia e por IP.
    try {
      await takeQuota("avatar");
    } catch (err) {
      if (err instanceof QuotaError) return { error: err.message };
      console.error(JSON.stringify({ event: "creator.quota_failed", error: String(err) }));
      return { error: "Não deu para cadastrar agora. Tente de novo." };
    }
    try {
      const avatar = await createAvatarFromPhoto({ displayName: name, photo });
      anamAvatarId = avatar.id;
      ({ imageUrl: portrait, idleUrl: idleVideo } = await copyAvatarMedia(handle.slice(1).toLowerCase(), avatar));
    } catch (err) {
      console.error(JSON.stringify({ event: "creator.avatar_failed", error: String(err) }));
      const status = err instanceof AnamError ? err.status : undefined;
      // A Anam recusou (4xx): nenhum avatar foi criado, a cota volta. Num 504 ele pode existir.
      if (status && status >= 400 && status < 500) await refundQuota("avatar").catch(() => undefined);
      const photoProblem = status === 400 || status === 413 || status === 415 || status === 422;
      return {
        error: photoProblem
          ? "Não deu para criar o avatar com essa foto. Use uma foto de frente, com um só rosto e boa luz."
          : status === 429
            ? "Muitos avatares estão sendo criados agora. Tente de novo em alguns minutos."
            : "Não deu para criar o avatar agora. Tente de novo mais tarde.",
      };
    }
  }

  let id: string;
  try {
    const c = await createCreator({
      name,
      handle,
      bio: (get("bio") || "Criador no Avatara.").slice(0, 160),
      niches,
      voiceStyle: get("voiceStyle").slice(0, 300),
      greeting: null,
      // A URL da Anam expira (ver media.ts): sem cópia no R2, fica o retrato padrão.
      imageUrl:
        portrait ||
        (lookId && isHttps(lookImage) ? lookImage : "") ||
        (isHttps(photoUrl) ? photoUrl : "") ||
        PLACEHOLDER_PORTRAIT,
      previewVideoUrl: idleVideo,
      liveAvatar: { gender, look: DEFAULT_LOOK },
      heygenAvatarId: lookId || null,
      // No modo realista, a voz do vídeo HeyGen vem do gênero (sem ela, o vídeo do retrato não sai).
      heygenVoiceId: realistic ? await defaultHeygenVoice(gender) : get("voiceId") || null,
      anamAvatarId,
      anamVoiceId,
      priceCents: price,
      blockedCategories: parseBlocked(formData),
      autoApprove: false,
    });
    id = c.id;
  } catch (err) {
    console.error(JSON.stringify({ event: "creator.create_failed", error: String(err) }));
    // O Drizzle embrulha o erro do D1: o "UNIQUE constraint failed" fica em cause.
    // Dois envios ao mesmo tempo com o mesmo @ ainda caem aqui.
    const cause = err instanceof Error && err.cause ? String(err.cause) : String(err);
    const dup = cause.includes("UNIQUE");
    return { error: dup ? "Esse @ já está no Avatara." : "Não deu para cadastrar agora. Tente de novo." };
  }
  await rememberCreator(id);
  redirect(`/criador?id=${id}`);
}

/** O criador muda a própria licença: preço, o que não divulga, pré-aprovar e pausar. */
export async function updateCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = String(formData.get("id") ?? "");
  const price = parseBRLToCents(String(formData.get("price") ?? ""));
  return run(
    async () => {
      const creator = await getCreator(id);
      if (!creator) throw new ActionError("Criador não encontrado.");
      if (creator.demo) {
        throw new ActionError("Este é um avatar de demonstração: a licença dele não pode ser alterada aqui.");
      }
      if (!(await canManageCreator(creator))) {
        throw new ActionError("Só quem cadastrou este avatar pode mudar a licença.");
      }
      if (!price || price < MIN_PRICE_CENTS) throw new ActionError("O preço mínimo por vídeo é R$ 10,00.");
      if (price > MAX_PRICE_CENTS) throw new ActionError("O preço máximo por vídeo é R$ 100.000,00.");
      await updateCreatorSettings(id, {
        priceCents: price,
        autoApprove: formData.get("autoApprove") === "on",
        licenseActive: formData.get("licenseActive") === "on",
        blockedCategories: parseBlocked(formData),
      });
    },
    "Salvo.",
    "Não deu para salvar agora.",
  );
}

/** A pessoa escolheu outra moeda para ver os preços. */
export async function setCurrencyAction(currency: Currency): Promise<void> {
  if (!isCurrency(currency)) return;
  const jar = await cookies();
  jar.set(CURRENCY_COOKIE, currency, {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  refresh();
}
