import crypto from "node:crypto";
import { cookies } from "next/headers";
import { canRunLive } from "@/lib/live-access";
import { getOrder, liveProductsOpen } from "@/lib/market";
import { authorizeUrl, mercadoLivreConfigured, ML_STATE_COOKIE } from "@/lib/mercado-livre";

/**
 * Começa a conexão da loja do Mercado Livre com uma live paga: guarda um
 * `state` aleatório num cookie (contra CSRF) e manda para a autorização no
 * Mercado Livre.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const orderId = url.searchParams.get("order") ?? "";
  const back = (q: string) => Response.redirect(new URL(`/pedidos/${encodeURIComponent(orderId)}?ml=${q}`, url), 303);
  if (!mercadoLivreConfigured()) return back("nao-configurado");
  const order = orderId ? await getOrder(orderId) : null;
  if (!order || order.kind !== "live" || !(await canRunLive(order))) {
    return Response.json({ error: "Live não encontrada." }, { status: 404 });
  }
  if (!liveProductsOpen(order)) return back("fechada");
  const state = `${order.id}.${crypto.randomBytes(18).toString("base64url")}`;
  const jar = await cookies();
  jar.set(ML_STATE_COOKIE, state, {
    httpOnly: true,
    // O Mercado Livre volta por um link (navegação de topo): lax manda o cookie.
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 15 * 60,
    path: "/api/mercado-livre",
  });
  return Response.redirect(authorizeUrl(state), 303);
}
