import crypto from "node:crypto";
import { safeEqual } from "./crypto";

/**
 * Cliente mínimo da API v2 da AbacatePay:
 * - Pix transparente (o QR na página do pedido).
 * - Checkout (a página de pagamento da AbacatePay), para cartão em até 12x e
 *   boleto. O checkout cobra produtos: cada pedido cria um produto com o valor dele.
 * A mesma URL serve produção e Modo Teste: quem decide é a chave (abc_dev_ ou abc_prod_).
 * Docs: https://docs.abacatepay.com/pages/transparents/create e
 * https://docs.abacatepay.com/pages/cobrar/checkout
 */

const BASE_URL = "https://api.abacatepay.com/v2";
/** Tempo máximo de uma chamada: ensureOrderPix roda durante a renderização da página do pedido. */
const TIMEOUT_MS = 10_000;

export type PixStatus =
  | "PENDING"
  | "EXPIRED"
  | "CANCELLED"
  | "PAID"
  | "UNDER_DISPUTE"
  | "REFUNDED"
  | "REDEEMED"
  | "APPROVED"
  | "FAILED";

export interface PixCharge {
  id: string;
  amount: number;
  status: PixStatus;
  devMode: boolean;
  brCode: string;
  brCodeBase64: string;
  expiresAt: string;
}

interface Envelope<T> {
  data: T | null;
  success: boolean;
  error: string | null;
}

/** Erro do Pix com mensagem nossa, para a tela. O detalhe técnico vai só para o log. */
export class AbacatePayError extends Error {}

function apiKey(): string {
  const key = process.env.ABACATEPAY_API_KEY;
  if (!key) {
    console.error(JSON.stringify({ event: "abacatepay.key_missing" }));
    throw new AbacatePayError("O Pix não está disponível agora. Tente de novo mais tarde.");
  }
  return key;
}

const PIX_DOWN = "O Pix está fora do ar agora. Tente de novo em alguns instantes.";
const CHECKOUT_DOWN = "O pagamento com cartão ou boleto está fora do ar agora. Tente de novo em alguns instantes.";

async function call<T>(path: string, init: RequestInit = {}, down = PIX_DOWN): Promise<T> {
  // Sem a query (ids de Pix) no log.
  const logPath = path.split("?")[0];
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiKey()}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
      cache: "no-store",
      signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    if (err instanceof AbacatePayError) throw err;
    console.error(JSON.stringify({ event: "abacatepay.network_error", path: logPath, error: String(err) }));
    throw new AbacatePayError(down);
  }
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body?.success || !body.data) {
    console.error(
      JSON.stringify({
        event: "abacatepay.call_failed",
        path: logPath,
        status: res.status,
        error: body?.error ?? null,
      }),
    );
    throw new AbacatePayError(down);
  }
  return body.data;
}

export function createPix(input: {
  amountCents: number;
  description: string;
  expiresInSeconds: number;
  externalId: string;
  chargeId: string;
}): Promise<PixCharge> {
  return call<PixCharge>("/transparents/create", {
    method: "POST",
    body: JSON.stringify({
      method: "PIX",
      data: {
        amount: input.amountCents,
        description: input.description.slice(0, 500),
        expiresIn: Math.max(300, input.expiresInSeconds),
        externalId: input.externalId,
        metadata: { chargeId: input.chargeId },
      },
    }),
  });
}

export function checkPix(
  pixId: string,
): Promise<{ id: string; status: PixStatus; expiresAt: string }> {
  return call(`/transparents/check?id=${encodeURIComponent(pixId)}`);
}

/** Só funciona com chave do Modo Teste: marca o Pix como pago e dispara o webhook. */
export function simulatePixPayment(pixId: string): Promise<PixCharge> {
  return call<PixCharge>(
    `/transparents/simulate-payment?id=${encodeURIComponent(pixId)}`,
    { method: "POST" },
  );
}

export type CheckoutMethod = "PIX" | "CARD" | "BOLETO";
export type CheckoutStatus = "PENDING" | "EXPIRED" | "CANCELLED" | "PAID" | "REFUNDED" | "REDEEMED" | "UNDER_DISPUTE";

export interface Checkout {
  id: string;
  /** A página de pagamento da AbacatePay. */
  url: string;
  amount: number;
  paidAmount: number | null;
  status: CheckoutStatus;
  devMode: boolean;
  externalId: string | null;
}

/** O boleto só vale de R$ 3,00 para cima; cada parcela do cartão, de R$ 10,00. */
const BOLETO_MIN_CENTS = 300;
const INSTALLMENT_MIN_CENTS = 1000;
const MAX_INSTALLMENTS = 12;

/** As formas do checkout e o máximo de parcelas para um valor, nas regras da AbacatePay. */
export function checkoutPlan(amountCents: number): { methods: CheckoutMethod[]; maxInstallments: number } {
  const methods: CheckoutMethod[] = amountCents >= BOLETO_MIN_CENTS ? ["CARD", "BOLETO"] : ["CARD"];
  const maxInstallments = Math.min(MAX_INSTALLMENTS, Math.max(1, Math.floor(amountCents / INSTALLMENT_MIN_CENTS)));
  return { methods, maxInstallments };
}

/**
 * O externalId do checkout: o pedido e o valor. O checkout é idempotente pelo
 * externalId, então o mesmo pedido com o mesmo valor reabre o mesmo checkout.
 */
export function checkoutExternalId(orderId: string, amountCents: number): string {
  return `${orderId}-${amountCents}`;
}

/** O pedido de um externalId de checkout, ou null se ele não for nosso. */
export function orderIdFromCheckout(externalId: string | null | undefined): string | null {
  const m = /^(.+)-(\d+)$/.exec(externalId ?? "");
  return m ? m[1] : null;
}

/** Cria o produto que o checkout cobra. O externalId de produto não se repete: a AbacatePay recusa um repetido. */
export function createProduct(input: { externalId: string; name: string; priceCents: number }): Promise<{ id: string }> {
  return call<{ id: string }>(
    "/products/create",
    {
      method: "POST",
      body: JSON.stringify({
        externalId: input.externalId,
        name: input.name.slice(0, 200),
        price: input.priceCents,
        currency: "BRL",
      }),
    },
    CHECKOUT_DOWN,
  );
}

/** Abre um checkout de um produto, com cartão (em parcelas) e boleto, e volta para `returnUrl` no fim. */
export function createCheckout(input: {
  productId: string;
  externalId: string;
  amountCents: number;
  returnUrl: string;
  chargeId: string;
}): Promise<Checkout> {
  const plan = checkoutPlan(input.amountCents);
  return call<Checkout>(
    "/checkouts/create",
    {
      method: "POST",
      body: JSON.stringify({
        items: [{ id: input.productId, quantity: 1 }],
        externalId: input.externalId,
        methods: plan.methods,
        card: { maxInstallments: plan.maxInstallments },
        returnUrl: input.returnUrl,
        completionUrl: input.returnUrl,
        metadata: { chargeId: input.chargeId },
      }),
    },
    CHECKOUT_DOWN,
  );
}

export function getCheckout(checkoutId: string): Promise<Checkout> {
  return call<Checkout>(`/checkouts/get?id=${encodeURIComponent(checkoutId)}`, {}, CHECKOUT_DOWN);
}

// Chave pública publicada pela AbacatePay, igual para todas as contas.
// https://docs.abacatepay.com/pages/notificacoes/seguranca
const ABACATEPAY_PUBLIC_KEY =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";

/**
 * Confere as duas provas de um webhook: o segredo (quem mandou) e a
 * assinatura HMAC-SHA256 em base64 do corpo cru (que o corpo não mudou).
 */
export function verifyWebhook(input: {
  rawBody: string;
  secretReceived: string | null;
  signature: string | null;
  expectedSecret: string | undefined;
}): boolean {
  if (!input.expectedSecret || !input.secretReceived || !input.signature) {
    return false;
  }
  if (!safeEqual(input.secretReceived, input.expectedSecret)) return false;
  const expectedSig = crypto
    .createHmac("sha256", ABACATEPAY_PUBLIC_KEY)
    .update(input.rawBody)
    .digest("base64");
  return safeEqual(expectedSig, input.signature);
}
