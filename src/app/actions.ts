"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { canManageCreator, rememberCreator } from "@/app/criador/access";
import { MARKETPLACES, type Marketplace } from "@/db/schema";
import { AbacatePayError } from "@/lib/abacatepay";
import { ConsentError, consentPath, restartConsent, revokeConsent, startConsent } from "@/lib/consent";
import { HeyGenError } from "@/lib/heygen";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import {
  approveOrder,
  createCreator,
  createOrder,
  getCreator,
  QuotaError,
  regenerateScript,
  rejectOrder,
  simulateOrderPayment,
  syncOrder,
  updateCreatorSettings,
} from "@/lib/market";
import { parseBRLToCents } from "@/lib/money";
import { ScriptConfigError } from "@/lib/script";
import { NICHES, seedDemoData } from "@/lib/seed";
import { normalizeBlocked } from "@/lib/blocked";
import { TwinError, renewTwinConsent, retryTwin } from "@/lib/twin";
import { rememberOrder } from "@/lib/visitor";
import { CURRENCIES, type Currency } from "@/lib/currency";
import { CURRENCY_COOKIE } from "@/lib/region";
import { cookies } from "next/headers";

export type FormState = { error?: string; ok?: string } | null;

/** Só mensagens que fomos nós que escrevemos chegam à tela; o resto vira uma genérica. */
function errorMessage(err: unknown, fallback: string): string {
  if (
    err instanceof QuotaError ||
    err instanceof ScriptConfigError ||
    err instanceof AbacatePayError ||
    err instanceof HeyGenError
  ) {
    return err.message;
  }
  return fallback;
}

/** O vendedor contrata um vídeo: a IA escreve o roteiro e o pedido vai para o Pix. */
export async function createOrderAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const marketplace = get("marketplace") as Marketplace;
  const priceText = get("productPrice");
  const productPriceCents = priceText ? parseBRLToCents(priceText) : null;

  if (get("sellerName").length < 2) return { error: "Diga o seu nome ou o da sua loja." };
  if (!/^\S+@\S+\.\S+$/.test(get("sellerEmail"))) return { error: "E-mail inválido." };
  if (!MARKETPLACES.includes(marketplace)) return { error: "Escolha onde o produto é vendido." };
  if (get("productName").length < 2) return { error: "Qual é o produto?" };
  if (priceText && !productPriceCents) return { error: "Preço do produto inválido." };
  if (get("productDetails").length < 20) {
    return { error: "Conte um pouco mais do produto (pelo menos uma frase)." };
  }
  const url = get("productUrl");
  if (url && !/^https?:\/\//.test(url)) return { error: "O link precisa começar com https://" };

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
      sellerEmail: get("sellerEmail").slice(0, 120),
      marketplace,
      productName: get("productName").slice(0, 120),
      productUrl: url ? url.slice(0, 500) : null,
      productPriceCents,
      productDetails: get("productDetails").slice(0, 3000),
    });
  } catch (err) {
    console.error(JSON.stringify({ event: "order.create_failed", error: String(err) }));
    if (
      err instanceof Error &&
      ["Este avatar não está disponível.", "Este avatar ainda não tem o consentimento aceito."].includes(err.message)
    ) {
      return { error: err.message };
    }
    return { error: errorMessage(err, "Não deu para criar o pedido agora. Tente de novo em instantes.") };
  }
  await rememberOrder(id);
  redirect(`/pedidos/${id}`);
}

async function run(fn: () => Promise<void>, ok: string, fallback: string): Promise<FormState> {
  try {
    await fn();
    refresh();
    return { ok };
  } catch (err) {
    console.error(JSON.stringify({ event: "action.failed", error: String(err) }));
    return { error: errorMessage(err, fallback) };
  }
}

export async function regenerateScriptAction(orderId: string): Promise<FormState> {
  return run(() => regenerateScript(orderId), "Roteiro novo pronto.", "Não deu para refazer o roteiro.");
}

export async function simulatePaymentAction(orderId: string): Promise<FormState> {
  return run(() => simulateOrderPayment(orderId), "Pagamento simulado.", "Não deu para simular.");
}

export async function syncPaymentAction(orderId: string): Promise<FormState> {
  return run(() => syncOrder(orderId, true), "Status atualizado.", "Não deu para consultar.");
}

export async function approveOrderAction(orderId: string): Promise<FormState> {
  return run(() => approveOrder(orderId), "Aprovado: o vídeo está sendo gerado.", "Não deu para aprovar.");
}

export async function rejectOrderAction(orderId: string, reason: string): Promise<FormState> {
  return run(() => rejectOrder(orderId, reason.slice(0, 300)), "Recusado.", "Não deu para recusar.");
}

/**
 * Cadastro de criador, com os três termos marcados. O avatar ainda não existe:
 * o cadastro fica "pending" e fora da vitrine, e a pessoa segue para gravar o
 * vídeo de consentimento (lib/consent.ts). A foto do avatar sai desse vídeo.
 */
export async function createCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const niches = formData
    .getAll("niches")
    .map(String)
    .filter((n) => (NICHES as readonly string[]).includes(n));
  const price = parseBRLToCents(get("price"));
  const consents = ["consentImage", "consentApproval", "consentLabel"].every((k) => formData.get(k) === "on");
  const gender: "F" | "M" = get("gender") === "M" ? "M" : "F";
  const fullName = get("fullName").replace(/\s+/g, " ");

  if (get("name").length < 2) return { error: "Qual é o seu nome de criador?" };
  if (fullName.split(" ").length < 2 || fullName.length > 120) {
    return { error: "Escreva o seu nome completo, como vai dizer no vídeo." };
  }
  if (!/^@?[\w.]{2,30}$/.test(get("handle"))) return { error: "Use um @ válido, sem espaços." };
  if (niches.length === 0) return { error: "Escolha pelo menos um nicho." };
  if (!price || price < 1000) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  if (get("voiceStyle").length < 10) return { error: "Descreva o seu jeito de falar." };
  if (!consents) return { error: "Para licenciar o seu avatar, aceite os três termos." };

  const handle = get("handle").startsWith("@") ? get("handle") : `@${get("handle")}`;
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
      liveAvatar: { kind: "voice", gender, look: DEFAULT_LOOK },
      // O rosto e a voz dos vídeos vêm do gêmeo digital treinado com o vídeo do criador.
      heygenAvatarId: null,
      heygenVoiceId: null,
      anamAvatarId: null,
      anamVoiceId: null,
      priceCents: price,
      blockedCategories: normalizeBlocked(formData.getAll("blocked")),
      autoApprove: false,
    });
    token = await startConsent(c.id, fullName);
    await rememberCreator(c.id);
  } catch (err) {
    const dup = String(err).includes("UNIQUE");
    return { error: dup ? "Esse @ já está no Avatara." : "Não deu para cadastrar agora. Tente de novo." };
  }
  redirect(consentPath(token));
}

/** Link novo de consentimento, para quem ainda não gravou ou não passou. */
export async function restartConsentAction(creatorId: string): Promise<FormState> {
  let token: string;
  try {
    token = await restartConsent(creatorId);
  } catch (err) {
    return { error: err instanceof ConsentError ? err.message : "Não deu para abrir um link novo." };
  }
  redirect(consentPath(token));
}

/** Revoga a licença de vez: o rosto é apagado e o avatar não volta. */
export async function revokeConsentAction(creatorId: string): Promise<FormState> {
  try {
    await revokeConsent(creatorId);
  } catch (err) {
    console.error(JSON.stringify({ event: "consent.revoke_failed", creatorId, error: String(err) }));
    return { error: err instanceof ConsentError ? err.message : "Não deu para revogar agora. Tente de novo." };
  }
  refresh();
  return { ok: "Licença revogada. O seu rosto foi apagado." };
}

export async function updateCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = String(formData.get("id") ?? "");
  const creator = await getCreator(id);
  if (!creator) return { error: "Criador não encontrado." };
  if (creator.demo) {
    return { error: "Este é um avatar de demonstração: a licença dele não pode ser alterada aqui." };
  }
  const price = parseBRLToCents(String(formData.get("price") ?? ""));
  if (!price || price < 1000) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  await updateCreatorSettings(id, {
    priceCents: price,
    autoApprove: formData.get("autoApprove") === "on",
    // Só volta a ficar ativa com o consentimento em vídeo aceito.
    licenseActive: creator.consentStatus === "accepted" && formData.get("licenseActive") === "on",
    blockedCategories: normalizeBlocked(formData.getAll("blocked")),
  });
  refresh();
  return { ok: "Salvo." };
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

/** Recria os avatares de demonstração que faltarem (idempotente). */
export async function seedAction(): Promise<void> {
  await seedDemoData();
  refresh();
}

/** A pessoa escolheu outra moeda para ver os preços. */
export async function setCurrencyAction(currency: Currency): Promise<void> {
  if (!CURRENCIES.includes(currency)) return;
  const jar = await cookies();
  jar.set(CURRENCY_COOKIE, currency, {
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  refresh();
}
