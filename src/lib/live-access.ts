import crypto from "node:crypto";
import { canManageCreator } from "@/app/criador/access";
import { safeEqual } from "./crypto";
import { serverSecret } from "./guard";
import type { OrderView } from "./market";
import { canManageOrder } from "./company";

/**
 * Quem pode pôr uma live paga no ar, sem login: o navegador que comprou (o
 * cookie de "Meus pedidos") ou a empresa dona dela, o criador no uso próprio, ou quem tem o link de
 * transmissão. O link leva uma chave (HMAC do id com o segredo do servidor),
 * porque a fonte de navegador do OBS ou do TikTok LIVE Studio não tem os
 * cookies do navegador da loja. Só no servidor.
 */

/** Chave do link de transmissão; null sem segredo em produção. */
export function liveKey(orderId: string): string | null {
  const secret = serverSecret();
  return secret ? crypto.createHmac("sha256", secret).update(`live:${orderId}`).digest("base64url") : null;
}

/** O link de transmissão, relativo ao site. */
export function broadcastPath(orderId: string): string | null {
  const key = liveKey(orderId);
  return key ? `/live/${orderId}?k=${key}` : null;
}

/** A chave do link confere com a live? */
export function validLiveKey(orderId: string, key: string | null | undefined): boolean {
  const expected = liveKey(orderId);
  return Boolean(key && expected && safeEqual(key, expected));
}

/**
 * Este navegador (ou este link) pode pôr a live no ar? O painel de uma persona
 * de demonstração é aberto a todos, então ele não dá acesso às lives dela: lá
 * vale só o cookie de quem comprou ou o link.
 */
export async function canRunLive(order: OrderView, key?: string | null): Promise<boolean> {
  if (validLiveKey(order.id, key)) return true;
  // A conta da empresa ou o navegador da compra avulsa.
  if (await canManageOrder(order)) return true;
  return order.selfUse && !order.creator.demo && (await canManageCreator(order.creator));
}
