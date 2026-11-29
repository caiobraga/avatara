"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { canManageCreator, rememberCreator } from "@/app/criador/access";
import { MARKETPLACES, type Marketplace } from "@/db/schema";
import { AbacatePayError } from "@/lib/abacatepay";
import { normalizeBlocked } from "@/lib/blocked";
import { ConsentError, consentPath, restartConsent, revokeConsent, startConsent } from "@/lib/consent";
import { isCurrency, type Currency } from "@/lib/currency";
import { callerKey, QuotaError } from "@/lib/guard";
import { HeyGenError } from "@/lib/heygen";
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
import { parseBRLToCents } from "@/lib/money";
import { isNiche } from "@/lib/personas";
import { CURRENCY_COOKIE } from "@/lib/region";
import { ScriptConfigError, ScriptRetryError } from "@/lib/script";
import { TwinError, renewTwinConsent, retryTwin } from "@/lib/twin";
import { myOrderIds, rememberOrder } from "@/lib/visitor";

export type FormState = { error?: string; ok?: string } | null;

const MIN_PRICE_CENTS = 1000;
/** Teto de preço (R$ 100.000,00): acima disso é erro de digitação, não preço. */
const MAX_PRICE_CENTS = 100_000_00;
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

  const selfUse = get("selfUse") === "1";
  if (selfUse) {
    const creator = await getCreator(get("creatorId"));
    if (!creator || !(await canManageCreator(creator))) {
      return { error: "Só o criador do avatar, no navegador em que se cadastrou, usa o preço reduzido." };
    }
  }

  let id: string;
  try {
    id = await createOrder({
      selfUse,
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
 * Cadastro de criador, com os três termos marcados. O avatar ainda não existe:
 * o cadastro fica "pending" e fora da vitrine, e a pessoa segue para gravar o
 * vídeo de consentimento (lib/consent.ts). A foto do avatar sai desse vídeo.
 */
export async function createCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const niches = formData.getAll("niches").map(String).filter(isNiche);
  const price = parseBRLToCents(get("price"));
  const consents = ["consentImage", "consentApproval", "consentLabel"].every((k) => formData.get(k) === "on");
  const gender: "F" | "M" = get("gender") === "M" ? "M" : "F";
  const fullName = get("fullName").replace(/\s+/g, " ");

  if (get("name").length < 2) return { error: "Qual é o seu nome de criador?" };
  // O nome entra no prompt da sala ao vivo: só letras, números e pontuação simples.
  if (!/^[\p{L}\p{M}\p{N} .'&-]{2,60}$/u.test(get("name"))) {
    return { error: "Use só letras, números e pontuação simples no nome." };
  }
  if (fullName.split(" ").length < 2 || fullName.length > 120) {
    return { error: "Escreva o seu nome completo, como vai dizer no vídeo." };
  }
  if (!/^@?[\w.]{2,30}$/.test(get("handle"))) return { error: "Use um @ válido, sem espaços." };
  if (niches.length === 0) return { error: "Escolha pelo menos um nicho." };
  if (!price || price < MIN_PRICE_CENTS) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  if (price > MAX_PRICE_CENTS) return { error: "O preço máximo por vídeo é R$ 100.000,00." };
  if (get("voiceStyle").length < 10) return { error: "Descreva o seu jeito de falar." };
  if (!consents) return { error: "Para licenciar o seu avatar, aceite os três termos." };

  // Em minúsculas: o índice único do @ não diferencia "@Lu" de "@lu" sozinho.
  const handle = `@${get("handle").replace(/^@/, "").toLowerCase()}`;
  try {
    if (await isHandleTaken(handle)) return { error: "Esse @ já está no Avatara." };
  } catch (err) {
    console.error(JSON.stringify({ event: "creator.handle_check_failed", error: String(err) }));
    return { error: "Não deu para cadastrar agora. Tente de novo." };
  }

  let token: string;
  try {
    const c = await createCreator({
      name: get("name").slice(0, 60),
      handle,
      bio: (get("bio") || "Criador no Avatara.").slice(0, 160),
      niches,
      voiceStyle: get("voiceStyle").slice(0, 300),
      greeting: null,
      imageUrl: PLACEHOLDER_PORTRAIT,
      previewVideoUrl: null,
      liveAvatar: { gender, look: DEFAULT_LOOK },
      // O rosto e a voz dos vídeos vêm do gêmeo digital treinado com o vídeo do criador.
      heygenAvatarId: null,
      heygenVoiceId: null,
      anamAvatarId: null,
      anamVoiceId: null,
      priceCents: price,
      blockedCategories: parseBlocked(formData),
      autoApprove: false,
    });
    token = await startConsent(c.id, fullName);
    await rememberCreator(c.id);
  } catch (err) {
    console.error(JSON.stringify({ event: "creator.create_failed", error: String(err) }));
    // O Drizzle embrulha o erro do D1: o "UNIQUE constraint failed" fica em cause.
    // Dois envios ao mesmo tempo com o mesmo @ ainda caem aqui.
    const cause = err instanceof Error && err.cause ? String(err.cause) : String(err);
    const dup = cause.includes("UNIQUE");
    return { error: dup ? "Esse @ já está no Avatara." : "Não deu para cadastrar agora. Tente de novo." };
  }
  redirect(consentPath(token));
}

/** Só o navegador que cadastrou o avatar mexe no consentimento dele. */
async function requireOwnCreator(creatorId: string): Promise<void> {
  const creator = await getCreator(creatorId);
  if (!creator || !(await canManageCreator(creator))) {
    throw new ActionError("Só quem cadastrou este avatar pode fazer isso.");
  }
}

/** Link novo de consentimento, para quem ainda não gravou ou não passou. */
export async function restartConsentAction(creatorId: string): Promise<FormState> {
  let token: string;
  try {
    await requireOwnCreator(creatorId);
    token = await restartConsent(creatorId);
  } catch (err) {
    return {
      error: err instanceof ConsentError || err instanceof ActionError ? err.message : "Não deu para abrir um link novo.",
    };
  }
  redirect(consentPath(token));
}

/** Revoga a licença de vez: o rosto é apagado e o avatar não volta. */
export async function revokeConsentAction(creatorId: string): Promise<FormState> {
  try {
    await requireOwnCreator(creatorId);
    await revokeConsent(creatorId);
  } catch (err) {
    console.error(JSON.stringify({ event: "consent.revoke_failed", creatorId, error: String(err) }));
    return {
      error:
        err instanceof ConsentError || err instanceof ActionError
          ? err.message
          : "Não deu para revogar agora. Tente de novo.",
    };
  }
  refresh();
  return { ok: "Licença revogada. O seu rosto foi apagado." };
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
        // Só volta a ficar ativa com o consentimento em vídeo aceito.
        licenseActive: creator.consentStatus === "accepted" && formData.get("licenseActive") === "on",
        blockedCategories: parseBlocked(formData),
      });
    },
    "Salvo.",
    "Não deu para salvar agora.",
  );
}

/** Ações do gêmeo digital: só o navegador que cadastrou o avatar (ou um avatar de demonstração). */
async function twinAction(creatorId: string, fn: () => Promise<void>, ok: string): Promise<FormState> {
  const creator = await getCreator(creatorId);
  if (!creator || !(await canManageCreator(creator))) return { error: "Só o criador deste avatar pode fazer isso." };
  try {
    await fn();
  } catch (err) {
    console.error(JSON.stringify({ event: "twin.action_failed", creatorId, error: String(err) }));
    return { error: err instanceof TwinError ? err.message : "Não deu agora. Tente de novo." };
  }
  refresh();
  return { ok };
}

/** Link novo para confirmar o avatar na HeyGen (o anterior vale 24 h). */
export async function renewTwinConsentAction(creatorId: string): Promise<FormState> {
  return twinAction(creatorId, () => renewTwinConsent(creatorId), "Link novo pronto.");
}

/** Manda de novo o vídeo para a HeyGen depois de uma falha. */
export async function retryTwinAction(creatorId: string): Promise<FormState> {
  return twinAction(creatorId, () => retryTwin(creatorId), "Vídeo enviado de novo para a HeyGen.");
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
