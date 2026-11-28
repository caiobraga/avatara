import crypto from "node:crypto";

/**
 * Cliente mínimo da API v2 da AbacatePay (checkout transparente Pix).
 * A mesma URL serve produção e Modo Teste: quem decide é a chave.
 * Docs: https://docs.abacatepay.com/pages/transparents/create
 */

const BASE_URL = "https://api.abacatepay.com/v2";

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

export class AbacatePayError extends Error {}

function apiKey(): string {
  const key = process.env.ABACATEPAY_API_KEY;
  if (!key) throw new AbacatePayError("ABACATEPAY_API_KEY não configurada.");
  return key;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey()}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body?.success || !body.data) {
    throw new AbacatePayError(
      body?.error ?? `AbacatePay respondeu ${res.status} em ${path}`,
    );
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

// Chave pública publicada pela AbacatePay, igual para todas as contas.
// https://docs.abacatepay.com/pages/notificacoes/seguranca
const ABACATEPAY_PUBLIC_KEY =
  "t9dXRhHHo3yDEj5pVDYz0frf7q6bMKyMRmxxCPIPp3RCplBfXRxqlC6ZpiWmOqj4L63qEaeUOtrCI8P0VMUgo6iIga2ri9ogaHFs0WIIywSMg0q7RmBfybe1E5XJcfC4IW3alNqym0tXoAKkzvfEjZxV6bE0oG2zJrNNYmUCKZyV0KZ3JS8Votf9EAWWYdiDkMkpbMdPggfh1EqHlVkMiTady6jOR3hyzGEHrIz2Ret0xHKMbiqkr9HS1JhNHDX9";

function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a, "utf8");
  const B = Buffer.from(b, "utf8");
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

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
