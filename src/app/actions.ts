"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { MARKETPLACES, type Marketplace } from "@/db/schema";
import {
  approveOrder,
  createCreator,
  createOrder,
  getCreator,
  QuotaError,
  regenerateScript,
  rejectOrder,
  simulateOrderPayment,
  syncOrderPayment,
  updateCreatorSettings,
} from "@/lib/market";
import { parseBRLToCents } from "@/lib/money";
import { ScriptConfigError } from "@/lib/script";
import { isEmpty, NICHES, seedDemoCreators } from "@/lib/seed";

export type FormState = { error?: string; ok?: string } | null;

const ORDERS_COOKIE = "avatara_pedidos";

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof QuotaError || err instanceof ScriptConfigError) return err.message;
  if (err instanceof Error && err.message.length < 200) return err.message;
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

  let id: string;
  try {
    id = await createOrder({
      creatorId: get("creatorId"),
      sellerName: get("sellerName"),
      sellerEmail: get("sellerEmail"),
      marketplace,
      productName: get("productName"),
      productUrl: url || null,
      productPriceCents,
      productDetails: get("productDetails").slice(0, 3000),
    });
  } catch (err) {
    console.error("createOrder", err);
    return { error: errorMessage(err, "Não deu para criar o pedido. Tente de novo.") };
  }

  // "Meus pedidos" deste navegador, sem login.
  const jar = await cookies();
  const ids = (jar.get(ORDERS_COOKIE)?.value ?? "").split(",").filter(Boolean);
  jar.set(ORDERS_COOKIE, [id, ...ids].slice(0, 30).join(","), {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 90,
    path: "/",
  });
  redirect(`/pedidos/${id}`);
}

export async function myOrderIds(): Promise<string[]> {
  const jar = await cookies();
  return (jar.get(ORDERS_COOKIE)?.value ?? "").split(",").filter(Boolean);
}

async function run(fn: () => Promise<void>, ok: string, fallback: string): Promise<FormState> {
  try {
    await fn();
    refresh();
    return { ok };
  } catch (err) {
    console.error(err);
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
  return run(() => syncOrderPayment(orderId), "Status atualizado.", "Não deu para consultar.");
}

export async function approveOrderAction(orderId: string): Promise<FormState> {
  return run(() => approveOrder(orderId), "Aprovado: o vídeo está sendo gerado.", "Não deu para aprovar.");
}

export async function rejectOrderAction(orderId: string, reason: string): Promise<FormState> {
  return run(() => rejectOrder(orderId, reason.slice(0, 300)), "Recusado.", "Não deu para recusar.");
}

/** Cadastro de criador, com os três consentimentos explícitos. */
export async function createCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const niches = formData.getAll("niches").map(String).filter((n) => (NICHES as readonly string[]).includes(n));
  const price = parseBRLToCents(get("price"));
  const consents = ["consentImage", "consentApproval", "consentLabel"].every((k) => formData.get(k) === "on");
  const lookId = get("heygenAvatarId");
  const imageUrl = get("imageUrl");

  if (get("name").length < 2) return { error: "Qual é o seu nome de criador?" };
  if (!/^@?[\w.]{2,30}$/.test(get("handle"))) return { error: "Use um @ válido, sem espaços." };
  if (niches.length === 0) return { error: "Escolha pelo menos um nicho." };
  if (!price || price < 1000) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  if (get("voiceStyle").length < 10) return { error: "Descreva o seu jeito de falar." };
  if (!lookId && !/^https:\/\//.test(imageUrl)) {
    return { error: "Escolha um avatar ou informe o link https da sua foto." };
  }
  if (!consents) return { error: "Para entrar na vitrine, aceite os três termos." };

  const handle = get("handle").startsWith("@") ? get("handle") : `@${get("handle")}`;
  const c = await createCreator({
    name: get("name"),
    handle,
    bio: get("bio") || "Criador no Avatara.",
    niches,
    voiceStyle: get("voiceStyle"),
    imageUrl: lookId ? get("lookImageUrl") || imageUrl : imageUrl,
    previewVideoUrl: null,
    heygenAvatarId: lookId || null,
    heygenVoiceId: get("voiceId") || null,
    priceCents: price,
    blockedCategories: get("blocked")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10),
    autoApprove: false,
    demo: false,
  });
  redirect(`/criador?id=${c.id}`);
}

export async function updateCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const id = String(formData.get("id") ?? "");
  const creator = await getCreator(id);
  if (!creator) return { error: "Criador não encontrado." };
  const price = parseBRLToCents(String(formData.get("price") ?? ""));
  if (!price || price < 1000) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  await updateCreatorSettings(id, {
    priceCents: price,
    autoApprove: formData.get("autoApprove") === "on",
    licenseActive: formData.get("licenseActive") === "on",
    blockedCategories: String(formData.get("blocked") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10),
  });
  refresh();
  return { ok: "Salvo." };
}

export async function seedAction(): Promise<void> {
  if (await isEmpty()) await seedDemoCreators();
  refresh();
}

