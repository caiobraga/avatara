"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { MARKETPLACES, type Marketplace } from "@/db/schema";
import { AbacatePayError } from "@/lib/abacatepay";
import { AnamError, anamConfigured, createAvatarFromPhoto, defaultVoice } from "@/lib/anam";
import { HeyGenError } from "@/lib/heygen";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import { copyToBlob } from "@/lib/media";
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

  let id: string;
  try {
    id = await createOrder({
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
    if (err instanceof Error && err.message === "Este avatar não está disponível.") return { error: err.message };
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

/** Cadastro de criador, com os três consentimentos explícitos. */
const MAX_PHOTO_BYTES = 4_500_000; // limite da Anam

/**
 * Cadastro de criador, com os três consentimentos explícitos. Com a Anam
 * configurada, a foto do próprio criador vira um avatar realista em tempo real.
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
  const photo = formData.get("photo");
  const hasPhoto = photo instanceof Blob && photo.size > 0;
  const lookId = get("heygenAvatarId");
  const imageUrl = get("imageUrl");
  const realistic = anamConfigured();

  if (get("name").length < 2) return { error: "Qual é o seu nome de criador?" };
  if (!/^@?[\w.]{2,30}$/.test(get("handle"))) return { error: "Use um @ válido, sem espaços." };
  if (niches.length === 0) return { error: "Escolha pelo menos um nicho." };
  if (!price || price < 1000) return { error: "O preço mínimo por vídeo é R$ 10,00." };
  if (get("voiceStyle").length < 10) return { error: "Descreva o seu jeito de falar." };
  if (realistic) {
    if (!hasPhoto) return { error: "Envie uma foto sua, de frente, para criar o seu avatar." };
    if (photo.size > MAX_PHOTO_BYTES) return { error: "A foto precisa ter até 4,5 MB." };
    if (!/^image\/(jpeg|png|webp)$/.test(photo.type)) return { error: "Envie a foto em JPG, PNG ou WebP." };
  } else if (!lookId && !/^https:\/\//.test(imageUrl)) {
    return { error: "Escolha um avatar ou informe o link https da sua foto." };
  }
  if (!consents) return { error: "Para entrar na vitrine, aceite os três termos." };

  const handle = get("handle").startsWith("@") ? get("handle") : `@${get("handle")}`;
  const name = get("name").slice(0, 60);

  // A foto do próprio criador vira o avatar realista dele (com o consentimento acima).
  let anamAvatarId: string | null = null;
  let anamVoiceId: string | null = null;
  let portrait: string | null = null;
  let idleVideo: string | null = null;
  if (realistic && hasPhoto) {
    try {
      const avatar = await createAvatarFromPhoto({ displayName: name, photo });
      anamAvatarId = avatar.id;
      anamVoiceId = await defaultVoice(gender);
      const slug = handle.slice(1).toLowerCase();
      const image = avatar.portraitImageUrl ?? avatar.imageUrl;
      [portrait, idleVideo] = await Promise.all([
        image ? copyToBlob(`avatars/${slug}-${avatar.id}.jpg`, image) : null,
        avatar.idleVideoUrl ? copyToBlob(`avatars/${slug}-${avatar.id}-idle.mp4`, avatar.idleVideoUrl) : null,
      ]);
    } catch (err) {
      console.error(JSON.stringify({ event: "creator.avatar_failed", error: String(err) }));
      const msg = err instanceof AnamError && err.status && err.status < 500 ? ` (${err.message})` : "";
      return {
        error: `Não deu para criar o avatar com essa foto${msg}. Use uma foto de frente, com um só rosto e boa luz.`,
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
      imageUrl: portrait ?? (lookId ? get("lookImageUrl") || imageUrl : imageUrl) ?? PLACEHOLDER_PORTRAIT,
      previewVideoUrl: idleVideo,
      liveAvatar: { kind: anamAvatarId && anamVoiceId ? "anam" : "voice", gender, look: DEFAULT_LOOK },
      heygenAvatarId: lookId || null,
      heygenVoiceId: get("voiceId") || null,
      anamAvatarId,
      anamVoiceId,
      priceCents: price,
      blockedCategories: get("blocked")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 10),
      autoApprove: false,
    });
    id = c.id;
  } catch (err) {
    const dup = String(err).includes("UNIQUE");
    return { error: dup ? "Esse @ já está no Avatara." : "Não deu para cadastrar agora. Tente de novo." };
  }
  redirect(`/criador?id=${id}`);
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
