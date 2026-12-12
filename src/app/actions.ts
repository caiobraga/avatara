"use server";

import { removeVideoPhoto, videoPhotoToLook, VideoPhotoError } from "@/lib/video-photo";
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { canManageCreator, rememberCreator } from "@/app/criador/access";
import { saveCreator } from "@/app/criador/data";
import { MARKETPLACES, type Marketplace } from "@/db/schema";
import { AbacatePayError } from "@/lib/abacatepay";
import { defaultVoice } from "@/lib/anam";
import { normalizeBlocked } from "@/lib/blocked";
import {
  handleError,
  LICENSE_RANGE,
  normalizeHandle,
  parseCreatorProfile,
  parseLicenseCents,
  type ProfileError,
} from "@/lib/creator-profile";
import { ConsentError, consentPath, restartConsent, revokeConsent, startConsent, startNewFace } from "@/lib/consent";
import { isCurrency, type Currency } from "@/lib/currency";
import { canManageOrder, currentCompanyId, storedProductImage } from "@/lib/company";
import { startScene } from "@/lib/full-body";
import { callerKey, QuotaError, takeQuota, withinBurstLimit } from "@/lib/guard";
import { DEFAULT_LOOK, PLACEHOLDER_PORTRAIT } from "@/lib/looks";
import {
  addLiveProduct,
  approveOrder,
  createCreator,
  createLiveOrder,
  createOrder,
  createAvatarVoiceOrder,
  createLiveRecordOrder,
  createOwnVideoOrder,
  createSpeechEdit,
  getCreator,
  getOrder,
  getOrderStatus,
  isHandleTaken,
  liveProductsOpen,
  regenerateScript,
  rejectOrder,
  removeLiveProduct,
  setLiveProductPhoto,
  ScriptRejectedError,
  simulateOrderPayment,
  syncOrder,
  UnavailableError,
} from "@/lib/market";
import { pickedFile } from "@/lib/image-file";
import { CoverError, removeCreatorCover, setCreatorCover } from "@/lib/cover";
import { applyLook, discardLook, isLookBackground, isLookOutfit, LookError, startLook } from "@/lib/look";
import { parseBRLToCents } from "@/lib/money";
import { canRunLive } from "@/lib/live-access";
import { deleteConnection, importShopProducts, removeShopProducts, TikTokShopError } from "@/lib/tiktok-shop";
import * as mercadoLivre from "@/lib/mercado-livre";
import { isLiveMinutes, platformMinuteCents } from "@/lib/pricing";
import { isProvider, PROVIDERS } from "@/lib/providers";
import { CURRENCY_COOKIE } from "@/lib/region";
import { ScriptConfigError, ScriptRetryError } from "@/lib/script";
import { rememberOrder } from "@/lib/visitor";
import { deleteRecording, getRecording, renameRecording } from "@/lib/recordings";
import { currentAccountId } from "@/lib/auth";
import { enterAccount } from "@/app/conta/enter";
import { liveVoiceAfter, resetCreatorVoice } from "@/lib/voice";

/** `field`: o campo que deu erro, para o formulário levar a pessoa até ele (opcional). */
export type FormState = { error?: string; ok?: string; field?: string } | null;

/** Teto do preço de um produto (R$ 100.000,00): acima disso é erro de digitação, não preço. */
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
    err instanceof LookError ||
    err instanceof VideoPhotoError ||
    err instanceof CoverError ||
    err instanceof AbacatePayError ||
    err instanceof TikTokShopError ||
    err instanceof mercadoLivre.MercadoLivreError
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

  // Quem grava: um dos provedores do avatar (createOrder confere se ele está liberado e pronto).
  const providerText = get("provider") || "anam";
  if (!isProvider(providerText)) return { error: "Escolha o tipo de vídeo." };
  const provider = providerText;

  // O produto veio do catálogo da empresa ou de um pedido antigo ("Pedir de novo"):
  // o servidor confere de novo, em storedProductImage, que este navegador pode usá-lo.
  const source = {
    companyProductId: get("companyProductId").slice(0, 40) || undefined,
    fromOrderId: get("fromOrderId").slice(0, 40) || undefined,
  };

  // Corpo inteiro: a foto do produto é obrigatória (lib/full-body.ts confere tipo e tamanho).
  // Sem foto nova, vale a guardada no catálogo ou no pedido antigo.
  let productImage: Blob | null = null;
  if (PROVIDERS[provider].format === "full_body") {
    const sent = formData.get("productImage");
    if (sent instanceof Blob && sent.size > 0) productImage = sent;
    else if (source.companyProductId || source.fromOrderId) {
      productImage = await storedProductImage(source).catch((err) => {
        console.error(JSON.stringify({ event: "order.stored_image_failed", error: String(err) }));
        return null;
      });
    }
    if (!productImage) return { error: "Para o vídeo de corpo inteiro, mande uma foto do produto." };
  }

  const selfUse = get("selfUse") === "1";
  if (selfUse) {
    const creator = await getCreator(get("creatorId"));
    // canManageCreator vale para todos num demo: o uso próprio é só do criador de verdade.
    if (!creator || creator.demo || !(await canManageCreator(creator))) {
      return { error: "Só o criador do avatar, no navegador em que se cadastrou, paga só o minuto de plataforma." };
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
      provider,
      productImage,
      companyId: await currentCompanyId(),
    });
  } catch (err) {
    console.error(JSON.stringify({ event: "order.create_failed", error: String(err) }));
    return { error: errorMessage(err, "Não deu para criar o pedido agora. Tente de novo em instantes.") };
  }
  await rememberOrder(id);
  redirect(`/pedidos/${id}`);
}

/**
 * A loja (ou o criador, no uso próprio) compra um pacote de minutos ao vivo com
 * o avatar: o pedido vai para o Pix e, depois da aprovação do criador, a live
 * abre no site ou é levada a uma plataforma de live pelo OBS.
 */
export async function createLiveOrderAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const minutes = Number(get("minutes"));
  const marketplace = (get("marketplace") || "tiktok_shop") as Marketplace;
  if (get("sellerName").length < 2) return { error: "Diga o seu nome ou o da sua loja." };
  if (!isLiveMinutes(minutes)) return { error: "Escolha quantos minutos de live." };
  if (!MARKETPLACES.includes(marketplace)) return { error: "Escolha onde os produtos são vendidos." };
  if (get("productDetails").length < 20) {
    return { error: "Conte o que vai ser vendido na live (pelo menos uma frase)." };
  }
  const selfUse = get("selfUse") === "1";
  if (selfUse) {
    const creator = await getCreator(get("creatorId"));
    if (!creator || !(await canManageCreator(creator))) {
      return { error: "Só o criador do avatar, no navegador em que se cadastrou, paga só o minuto de plataforma." };
    }
  }
  let id: string;
  try {
    // Cada pedido cria uma cobrança Pix: teto por rede e por dia.
    await takeQuota("liveOrder", await callerKey());
    id = await createLiveOrder({
      companyId: await currentCompanyId(),
      creatorId: get("creatorId"),
      sellerName: get("sellerName").slice(0, 80),
      marketplace,
      minutes,
      productDetails: get("productDetails").slice(0, 3000),
      selfUse,
    });
  } catch (err) {
    console.error(JSON.stringify({ event: "live_order.create_failed", error: String(err) }));
    return { error: errorMessage(err, "Não deu para criar a live agora. Tente de novo em instantes.") };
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

/** Quem fez o pedido neste navegador, ou a empresa dona dele (lib/company.ts). */
async function ownsOrder(orderId: string): Promise<boolean> {
  const order = await getOrder(orderId);
  return Boolean(order && (await canManageOrder(order)));
}

async function requireOwnOrder(orderId: string): Promise<void> {
  if (!(await ownsOrder(orderId))) throw new ActionError("Este pedido não é deste navegador nem da sua empresa.");
}

async function requireOrder(orderId: string) {
  const order = await getOrder(orderId);
  if (!order) throw new ActionError("Pedido não encontrado.");
  return order;
}

/**
 * Pode aprovar ou recusar como criador? Os avatares de demonstração ficam abertos
 * a todos (canManageCreator), então neles só quem fez o pedido (este navegador ou a empresa dele).
 */
async function actsAsCreator(order: {
  id: string;
  companyId: string | null;
  creator: { id: string; demo: boolean };
}): Promise<boolean> {
  if (order.creator.demo) return canManageOrder(order);
  return canManageCreator(order.creator);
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
        ? "Ainda não recebemos o pagamento. O Pix e o cartão costumam cair em segundos, o boleto em até 3 dias úteis; esta página atualiza sozinha."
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
        (await actsAsCreator(order)) || (order.status === "failed" && (await ownsOrder(orderId)));
      if (!allowed) throw new ActionError("Só o criador deste avatar pode aprovar.");
      if (order.status !== "awaiting_creator" && order.status !== "failed") throw new ActionError(ORDER_CHANGED);
      if (!order.creator.licenseActive) throw new ActionError("O criador pausou a licença deste avatar.");
      // Quem clicou paga a cota de vídeo do IP dele.
      const outcome = await approveOrder(orderId, await callerKey());
      if (outcome === "unchanged") throw new ActionError(ORDER_CHANGED);
      if (outcome !== "started") {
        // O avatar não pode gravar (o pedido fica como estava): run() só atualiza a tela no sucesso.
        refresh();
        throw new ActionError(outcome.failed);
      }
    },
    "Aprovado: o avatar grava o vídeo na página do pedido.",
    "Não deu para aprovar.",
  );
}

export async function rejectOrderAction(orderId: string, reason: string): Promise<FormState> {
  return run(
    async () => {
      const order = await requireOrder(orderId);
      if (!(await actsAsCreator(order))) throw new ActionError("Só o criador deste avatar pode recusar.");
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
  // Freio de rajada por rede: cada cadastro abre um link de consentimento no banco.
  if (!(await withinBurstLimit(`creator:${(await callerKey()) ?? "anon"}`))) {
    return { error: "Muitos cadastros seguidos desta rede. Espere um minuto e tente de novo." };
  }
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const parsed = parseCreatorProfile({
    name: get("name"),
    bio: get("bio"),
    niches: formData.getAll("niches").map(String),
    voiceStyle: get("voiceStyle"),
    greeting: get("greeting"),
  });
  const license = parseLicenseCents(get("license"));
  const consents = ["consentImage", "consentApproval", "consentLabel"].every((k) => formData.get(k) === "on");
  const gender: "F" | "M" = get("gender") === "M" ? "M" : "F";
  const fullName = get("fullName").replace(/\s+/g, " ");
  // Como o avatar grava: os provedores marcados, na ordem do formulário (o primeiro é o padrão).
  const providers = [...new Set(formData.getAll("providers").map(String).filter(isProvider))];

  if ("error" in parsed && parsed.field === "name") return parsed;
  if (handleError(get("handle"))) return { error: handleError(get("handle"))!, field: "handle" };
  if ("error" in parsed) return parsed;
  if (!license) return { error: LICENSE_RANGE, field: "license" };
  if (fullName.split(" ").length < 2 || fullName.length > 120) {
    return { error: "Escreva o seu nome completo, como vai dizer no vídeo.", field: "fullName" };
  }
  if (!consents) return { error: "Para licenciar o seu avatar, aceite os três termos.", field: "consentImage" };
  const { profile } = parsed;

  const handle = normalizeHandle(get("handle"));
  try {
    if (await isHandleTaken(handle)) return { error: "Esse @ já está no Avatara.", field: "handle" };
  } catch (err) {
    console.error(JSON.stringify({ event: "creator.handle_check_failed", error: String(err) }));
    return { error: "Não deu para cadastrar agora. Tente de novo." };
  }

  // A conta vem só no envio: quem ainda não entrou cria a conta (ou entra) aqui, na última
  // etapa do formulário. Assim a página do cadastro fica aberta para quem só quer ler.
  let accountId = await currentAccountId();
  if (!accountId) {
    const entered = await enterAccount(get("accountMode") === "signin" ? "signin" : "signup", formData);
    if ("error" in entered) return { error: entered.error, field: entered.field };
    accountId = entered.accountId;
    // A página volta já com a conta: um erro depois daqui não pede o e-mail de novo.
    refresh();
  }

  let token: string;
  try {
    const c = await createCreator({
      ...profile,
      accountId,
      handle,
      imageUrl: PLACEHOLDER_PORTRAIT,
      previewVideoUrl: null,
      liveAvatar: { gender, look: DEFAULT_LOOK },
      // O rosto realista sai de um quadro do vídeo de consentimento (lib/consent.ts).
      anamAvatarId: null,
      anamVoiceId: null,
      // Legado (preço por vídeo): a cobrança agora é por minuto. Fica o preço de um
      // minuto, para um Worker antigo (num rollback) não vender o vídeo a zero.
      priceCents: platformMinuteCents() + license,
      licenseMinuteCents: license,
      blockedCategories: parseBlocked(formData),
      autoApprove: false,
    });
    token = await startConsent(c.id, fullName);
    await rememberCreator(c.id);
    // O cadastro nasce com a Anam; outra escolha é gravada logo depois. Se falhar, dá para mudar em "Meu avatar".
    if (providers.length && providers.join() !== "anam") {
      await saveCreator(c.id, { avatarProviders: providers }).catch((err) =>
        console.error(JSON.stringify({ event: "creator.providers_failed", error: String(err) })),
      );
    }
  } catch (err) {
    console.error(JSON.stringify({ event: "creator.create_failed", error: String(err) }));
    // O Drizzle embrulha o erro do D1: o "UNIQUE constraint failed" fica em cause.
    // Dois envios ao mesmo tempo com o mesmo @ ainda caem aqui.
    const cause = err instanceof Error && err.cause ? String(err.cause) : String(err);
    const dup = cause.includes("UNIQUE");
    return dup
      ? { error: "Esse @ já está no Avatara.", field: "handle" }
      : { error: "Não deu para cadastrar agora. Tente de novo." };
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

/** Abre o link para gravar de novo e refazer o rosto do avatar (o rosto atual fica até o novo sair). */
export async function newFaceAction(creatorId: string): Promise<FormState> {
  let token: string;
  try {
    await requireOwnCreator(creatorId);
    token = await startNewFace(creatorId);
  } catch (err) {
    return {
      error: err instanceof ConsentError || err instanceof ActionError ? err.message : "Não deu para abrir o link agora.",
    };
  }
  redirect(consentPath(token));
}

/**
 * Corpo inteiro: o criador não gostou da cena com o produto na mão e pede outra.
 * Gasta a cota de cenas de quem clicou.
 */
export async function regenerateSceneAction(orderId: string): Promise<FormState> {
  try {
    const order = await getOrder(orderId);
    if (!order || !(await canManageCreator(order.creator))) return { error: "Só o criador do avatar pede outra cena." };
    if (order.format !== "full_body" || order.status !== "awaiting_creator") return { error: "Este pedido não espera a cena." };
    if (order.sceneJobId && !order.sceneImageUrl) return { error: "A cena ainda está sendo montada. Espere um pouco." };
    const started = await startScene(order, await callerKey());
    if (!started) return { error: "Faltam fotos para montar a cena (a do corpo ou a do produto)." };
  } catch (err) {
    console.error(JSON.stringify({ event: "full_body.scene_retry_failed", orderId, error: String(err) }));
    return { error: errorMessage(err, "Não deu para pedir outra cena agora.") };
  }
  refresh();
  return { ok: "Montando outra cena. Leva uns segundos." };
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

/**
 * O criador muda o próprio avatar. O formulário diz o que manda em campos
 * `section` (um ou mais):
 * - "profile": nome, bio, nichos, jeito de falar e saudação (o @ não muda);
 * - "license": preço por minuto, o que não divulga, pré-aprovar e pausar;
 * - "providers": como o avatar grava (os provedores, na ordem do formulário).
 * Sem `section` (formulário antigo), vale "license" + "providers", como antes.
 * Os avatares de demonstração não mudam.
 */
export async function updateCreatorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const id = get("id");
  const asked = formData.getAll("section").map(String);
  const sections = new Set(asked.length ? asked : ["license", "providers"]);
  const license = parseLicenseCents(get("license"));
  const providers = [...new Set(formData.getAll("providers").map(String).filter(isProvider))];
  const parsed = sections.has("profile")
    ? parseCreatorProfile({
        name: get("name"),
        bio: get("bio"),
        niches: formData.getAll("niches").map(String),
        voiceStyle: get("voiceStyle"),
        greeting: get("greeting"),
      })
    : null;
  let invalid: ProfileError | null = null;
  const result = await run(
    async () => {
      const creator = await getCreator(id);
      if (!creator) throw new ActionError("Criador não encontrado.");
      if (creator.demo) {
        throw new ActionError("Este é um avatar de demonstração: ele não pode ser alterado aqui.");
      }
      if (!(await canManageCreator(creator))) {
        throw new ActionError("Só quem cadastrou este avatar pode mudar o perfil e a licença.");
      }
      if (parsed && "error" in parsed) {
        invalid = parsed;
        throw new ActionError(parsed.error);
      }
      if (sections.has("license") && !license) {
        invalid = { error: LICENSE_RANGE, field: "license" };
        throw new ActionError(LICENSE_RANGE);
      }
      if (sections.has("providers") && providers.length === 0) {
        throw new ActionError("Deixe pelo menos um jeito de gravar marcado.");
      }
      // Trocar a voz: o gênero vai para a sala ao vivo, e a voz da Anam do mesmo gênero para os vídeos.
      const gender = get("gender");
      let voice: {
        liveAvatar: NonNullable<typeof creator.liveAvatar>;
        anamVoiceId: string | null;
        anamStockVoiceId: string | null;
      } | null = null;
      if (sections.has("profile") && (gender === "F" || gender === "M") && gender !== (creator.liveAvatar?.gender ?? "F")) {
        const voiceId = creator.anamAvatarId ? await defaultVoice(gender) : null;
        if (creator.anamAvatarId && !voiceId) {
          const msg = "Não deu para trocar a voz agora. Tente de novo.";
          invalid = { error: msg, field: "gender" };
          throw new ActionError(msg);
        }
        // Com a voz clonada em uso, ela fica: só a padrão (para voltar) troca de gênero.
        voice = { liveAvatar: { ...creator.liveAvatar, gender }, ...liveVoiceAfter(creator, voiceId ?? creator.anamVoiceId) };
      }
      await saveCreator(id, {
        ...(voice ?? {}),
        ...(parsed && "profile" in parsed ? parsed.profile : {}),
        ...(sections.has("license") && license
          ? {
              licenseMinuteCents: license,
              autoApprove: formData.get("autoApprove") === "on",
              // Só volta a ficar ativa com o consentimento em vídeo aceito.
              licenseActive: creator.consentStatus === "accepted" && formData.get("licenseActive") === "on",
              blockedCategories: parseBlocked(formData),
            }
          : {}),
        ...(sections.has("providers") ? { avatarProviders: providers } : {}),
      });
    },
    "Salvo.",
    "Não deu para salvar agora.",
  );
  const field = (invalid as ProfileError | null)?.field;
  return field && result?.error ? { ...result, field } : result;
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

/** Só quem pôs a live no ar (o comprador, ou o criador no uso próprio) mexe na vitrine dela. */
async function requireOwnLive(orderId: string) {
  const order = await getOrder(orderId);
  if (!order || order.kind !== "live" || !(await canRunLive(order))) throw new ActionError("Live não encontrada.");
  return order;
}

/** Como requireOwnLive, e os produtos ainda podem mudar (até o criador aprovar). */
async function requireEditableLive(orderId: string) {
  const order = await requireOwnLive(orderId);
  if (!liveProductsOpen(order)) {
    throw new ActionError("O criador já aprovou a live com estes produtos: eles não mudam mais.");
  }
  return order;
}

/** Traz de novo os produtos ativos da loja conectada do TikTok Shop. */
export async function importTikTokProductsAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      const n = await importShopProducts(await requireEditableLive(orderId));
      return n ? `${n} produto(s) do TikTok Shop na live.` : "A loja não tem produtos ativos.";
    },
    "Produtos atualizados.",
    "Não deu para trazer os produtos agora.",
  );
}

/**
 * Desconecta a loja do TikTok Shop: apaga o acesso. Antes da aprovação, os
 * produtos que vieram de lá saem da live; depois, ficam como o criador aprovou.
 */
export async function disconnectTikTokShopAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      const order = await requireOwnLive(orderId);
      await deleteConnection(orderId);
      if (liveProductsOpen(order)) await removeShopProducts(orderId);
    },
    "Loja desconectada.",
    "Não deu para desconectar agora.",
  );
}

/** Traz de novo os anúncios ativos da loja conectada do Mercado Livre. */
export async function importMercadoLivreProductsAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      const n = await mercadoLivre.importShopProducts(await requireEditableLive(orderId));
      return n ? `${n} produto(s) do Mercado Livre na live.` : "A loja não tem anúncios ativos.";
    },
    "Produtos atualizados.",
    "Não deu para trazer os produtos agora.",
  );
}

/**
 * Desconecta a loja do Mercado Livre: apaga o acesso. Antes da aprovação, os
 * produtos que vieram de lá saem da live; depois, ficam como o criador aprovou.
 */
export async function disconnectMercadoLivreAction(orderId: string): Promise<FormState> {
  return run(
    async () => {
      const order = await requireOwnLive(orderId);
      await mercadoLivre.deleteConnection(orderId);
      if (liveProductsOpen(order)) await mercadoLivre.removeShopProducts(orderId);
    },
    "Loja desconectada.",
    "Não deu para desconectar agora.",
  );
}

/** Um produto digitado para a live (loja fora do TikTok Shop, ou antes de conectar). */
export async function addLiveProductAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const get = (k: string) => String(formData.get(k) ?? "").trim();
  const priceText = get("price");
  const priceCents = priceText ? parseBRLToCents(priceText) : null;
  return run(
    async () => {
      const order = await requireEditableLive(get("orderId"));
      if (get("name").length < 2) throw new ActionError("Qual é o produto?");
      if (priceText && (!priceCents || priceCents > MAX_PRICE_CENTS)) throw new ActionError("Preço do produto inválido.");
      if (get("details").length < 20) throw new ActionError("Conte um pouco do produto (pelo menos uma frase).");
      await addLiveProduct(order, {
        name: get("name").slice(0, 120),
        priceCents: priceCents ?? 0,
        details: get("details").slice(0, 1500),
        photo: pickedFile(formData.get("image")),
      });
    },
    "Produto na live.",
    "Não deu para adicionar agora.",
  );
}

/** O criador deste navegador, para mexer no visual do avatar. */
async function requireLookCreator(creatorId: string) {
  const creator = await getCreator(creatorId);
  if (!creator || !(await canManageCreator(creator))) throw new ActionError("Só quem cadastrou este avatar pode mudar isso.");
  return creator;
}

/** Troca a imagem de capa da página pública do avatar. */
export async function setCoverAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return run(
    async () => {
      const image = pickedFile(formData.get("image"));
      if (!image) throw new ActionError("Escolha uma foto.");
      await setCreatorCover(await requireLookCreator(String(formData.get("creatorId") ?? "")), image);
    },
    "Capa nova salva: já aparece na sua página.",
    "Não deu para salvar a capa agora.",
  );
}

/** Tira a capa: a página volta a mostrar o retrato do avatar. */
export async function removeCoverAction(creatorId: string): Promise<FormState> {
  return run(async () => removeCreatorCover(await requireLookCreator(creatorId)), "Capa tirada.", "Não deu agora.");
}

/** Volta a live e os vídeos para a voz padrão e apaga o clone (lib/voice.ts). */
export async function resetVoiceAction(creatorId: string): Promise<FormState> {
  return run(async () => resetCreatorVoice(await requireLookCreator(creatorId)), "Voz padrão de volta.", "Não deu agora.");
}

/** Uma gravação de um avatar deste navegador (lib/recordings.ts). */
async function requireOwnRecording(id: string) {
  const rec = await getRecording(id.slice(0, 40));
  if (!rec) throw new ActionError("Gravação não encontrada.");
  await requireLookCreator(rec.creatorId);
  return rec;
}

/** Muda o nome de uma gravação. */
export async function renameRecordingAction(_prev: FormState, formData: FormData): Promise<FormState> {
  return run(
    async () => renameRecording((await requireOwnRecording(String(formData.get("id") ?? ""))).id, String(formData.get("title") ?? "")),
    "Nome salvo.",
    "Não deu para salvar o nome agora.",
  );
}

/** Apaga uma gravação e o arquivo, e volta para a lista de vídeos. */
export async function deleteRecordingAction(id: string): Promise<FormState> {
  let creatorId: string;
  try {
    const rec = await requireOwnRecording(id);
    creatorId = rec.creatorId;
    await deleteRecording(rec);
  } catch (err) {
    return { error: errorMessage(err, "Não deu para apagar agora.") };
  }
  redirect(`/criador/videos?id=${encodeURIComponent(creatorId)}&de=gravados`);
}

/** Gera a prévia de um visual novo (fundo e roupa) para o criador aprovar. */
export async function startLookAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const background = String(formData.get("background") ?? "");
  const outfit = String(formData.get("outfit") ?? "");
  return run(
    async () => {
      if (!isLookBackground(background) || !isLookOutfit(outfit)) throw new ActionError("Escolha o fundo e a roupa.");
      await startLook(await requireLookCreator(String(formData.get("creatorId") ?? "")), background, outfit);
    },
    "Gerando a prévia: leva uns segundos.",
    "Não deu para gerar a prévia agora.",
  );
}

/** Usa a prévia: o avatar passa a ter este visual na vitrine, na live e nos vídeos. */
export async function applyLookAction(creatorId: string): Promise<FormState> {
  return run(
    async () => applyLook(await requireLookCreator(creatorId)),
    "Visual novo pronto: o avatar já aparece com ele.",
    "Não deu para usar este visual agora. Tente de novo.",
  );
}

/** Tira a "Foto para os vídeos": os vídeos voltam a usar o retrato do avatar. */
export async function removeVideoPhotoAction(creatorId: string): Promise<FormState> {
  return run(async () => removeVideoPhoto(await requireLookCreator(creatorId)), "Foto tirada.", "Não deu agora.");
}

/** Põe a "Foto para os vídeos" como prévia do visual, para refazer o avatar ao vivo com ela. */
export async function videoPhotoToLookAction(creatorId: string): Promise<FormState> {
  return run(
    async () => videoPhotoToLook(await requireLookCreator(creatorId)),
    "A foto está na prévia do visual: confira e clique em \"Usar este visual\".",
    "Não deu para usar a foto agora.",
  );
}

/** Descarta a prévia do visual. */
export async function discardLookAction(creatorId: string): Promise<FormState> {
  return run(async () => discardLook(await requireLookCreator(creatorId)), "Prévia descartada.", "Não deu agora.");
}

/** "Mudar a fala": refaz um vídeo pronto com o texto do criador, num pedido novo (paga os minutos novos). */
export async function editSpeechAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const fromId = String(formData.get("fromOrderId") ?? "").slice(0, 40);
  let id: string;
  try {
    await requireOwnOrder(fromId);
    id = await createSpeechEdit(fromId, String(formData.get("fala") ?? "").slice(0, 6000));
  } catch (err) {
    if (!(err instanceof ActionError || err instanceof UnavailableError)) {
      console.error(JSON.stringify({ event: "order.speech_edit_failed", orderId: fromId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para refazer o vídeo agora. Tente de novo.") };
  }
  await rememberOrder(id);
  redirect(`/pedidos/${id}`);
}

/**
 * Vídeo próprio: o vídeo (e o trecho do áudio) já foram para o R2 pela rota
 * /api/own-video; aqui nasce o pedido com o Pix.
 */
export async function createOwnVideoAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const creatorId = String(formData.get("creatorId") ?? "").slice(0, 60);
  let id: string;
  try {
    if (formData.get("itsMe") !== "on") throw new ActionError("Confirme que é você no vídeo.");
    const creator = await getCreator(creatorId);
    if (!creator || !(await canManageCreator(creator))) throw new ActionError("Só o dono do avatar pede este vídeo.");
    const audioKey = String(formData.get("audioKey") ?? "").slice(0, 200);
    id = await createOwnVideoOrder({
      creatorId,
      videoKey: String(formData.get("videoKey") ?? "").slice(0, 200),
      audioKey: formData.get("voice") === "clone" && audioKey ? audioKey : null,
      fala: String(formData.get("fala") ?? "").slice(0, 6000),
      productName: String(formData.get("productName") ?? ""),
    });
  } catch (err) {
    if (!(err instanceof ActionError || err instanceof UnavailableError)) {
      console.error(JSON.stringify({ event: "order.own_video_failed", creatorId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para criar o pedido agora. Tente de novo.") };
  }
  await rememberOrder(id);
  redirect(`/pedidos/${id}`);
}

/** "Com o meu avatar": o avatar fala o áudio de uma gravação; o pedido vai para o Pix. */
export async function createAvatarVoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const recordingId = String(formData.get("recordingId") ?? "").slice(0, 40);
  const provider = formData.get("provider") === "omnihuman" ? "omnihuman" : "kling";
  let id: string;
  try {
    await requireOwnRecording(recordingId);
    id = await createAvatarVoiceOrder({
      recordingId,
      audioKey: String(formData.get("audioKey") ?? "").slice(0, 200),
      seconds: Number(formData.get("seconds")),
      provider,
    });
  } catch (err) {
    if (!(err instanceof ActionError || err instanceof UnavailableError)) {
      console.error(JSON.stringify({ event: "order.avatar_voice_failed", recordingId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para criar o pedido agora. Tente de novo.") };
  }
  await rememberOrder(id);
  redirect(`/pedidos/${id}`);
}

/** Compra (ou pega dos grátis do mês) minutos de "Gravar ao vivo com o meu avatar". */
export async function createLiveRecordOrderAction(creatorId: string, minutes: number): Promise<FormState> {
  let id: string;
  try {
    const creator = await getCreator(String(creatorId).slice(0, 60));
    if (!creator || !(await canManageCreator(creator))) throw new ActionError("Só o dono do avatar grava com ele.");
    id = await createLiveRecordOrder({ creatorId: creator.id, minutes: Number(minutes) });
  } catch (err) {
    if (!(err instanceof ActionError || err instanceof UnavailableError)) {
      console.error(JSON.stringify({ event: "order.live_record_failed", creatorId, error: String(err) }));
    }
    return { error: errorMessage(err, "Não deu para pegar os minutos agora. Tente de novo.") };
  }
  await rememberOrder(id);
  const order = await getOrder(id);
  // Grátis: já foi dado como pago (fica pronto em instantes) e a gravação começa nesta página. Com Pix, vai pagar.
  if (order && order.amountCents === 0 && order.status !== "awaiting_payment") {
    refresh();
    return { ok: "Minutos prontos. Pode gravar." };
  }
  redirect(`/pedidos/${id}`);
}

/** Tira um produto da live, enquanto os produtos ainda podem mudar. */
export async function removeLiveProductAction(orderId: string, productId: string): Promise<FormState> {
  return run(
    async () => {
      await requireEditableLive(orderId);
      await removeLiveProduct(orderId, productId);
    },
    "Produto removido.",
    "Não deu para remover agora.",
  );
}

/** Troca a foto de um produto da live. */
export async function setLiveProductPhotoAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const orderId = String(formData.get("orderId") ?? "");
  const productId = String(formData.get("productId") ?? "");
  const photo = pickedFile(formData.get("image"));
  return run(
    async () => {
      await requireEditableLive(orderId);
      if (!photo) throw new ActionError("Escolha uma foto.");
      await setLiveProductPhoto(orderId, productId, photo);
    },
    "Foto trocada.",
    "Não deu para trocar a foto agora.",
  );
}
