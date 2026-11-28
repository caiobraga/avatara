import crypto from "node:crypto";
import { cookies } from "next/headers";
import { safeEqual } from "./crypto";
import { serverSecret } from "./guard";

/**
 * "Meus pedidos" deste navegador, sem login: os ids ficam num cookie httpOnly,
 * cada um assinado (HMAC com o segredo do servidor), como o cookie do criador
 * em src/app/criador/access.ts. Saber o id de um pedido não basta para ser dono dele.
 */
const ORDERS_COOKIE = "avatara_pedidos";
const MAX_ORDERS = 30;

/**
 * Prova de que este navegador fez o pedido: HMAC do id (o rótulo `order:`
 * separa este uso dos outros). Sem segredo em produção, null.
 */
function orderToken(id: string): string | null {
  const secret = serverSecret();
  return secret ? crypto.createHmac("sha256", secret).update(`order:${id}`).digest("base64url") : null;
}

/** Pares "id.token" guardados neste navegador. */
async function storedOrders(): Promise<string[]> {
  const jar = await cookies();
  return (jar.get(ORDERS_COOKIE)?.value ?? "")
    .split(",")
    .filter((entry) => /^[\w-]{6,40}\.[\w-]{43}$/.test(entry));
}

/** Ids dos pedidos deste navegador: só os de assinatura válida (cookie antigo, sem token, fica vazio). */
export async function myOrderIds(): Promise<string[]> {
  return (await storedOrders()).flatMap((entry) => {
    const dot = entry.indexOf(".");
    const id = entry.slice(0, dot);
    const expected = orderToken(id);
    return expected && safeEqual(entry.slice(dot + 1), expected) ? [id] : [];
  });
}

/** Só pode ser chamado de uma Server Action ou de um Route Handler. */
export async function rememberOrder(id: string): Promise<void> {
  const token = orderToken(id);
  if (!token) return;
  const jar = await cookies();
  const others = (await storedOrders()).filter((entry) => !entry.startsWith(`${id}.`));
  jar.set(ORDERS_COOKIE, [`${id}.${token}`, ...others].slice(0, MAX_ORDERS).join(","), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 90,
    path: "/",
  });
}
