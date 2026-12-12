import { cookies } from "next/headers";
import { safeEqual } from "@/lib/crypto";
import { canRunLive } from "@/lib/live-access";
import { getOrder, liveProductsOpen } from "@/lib/market";
import { exchangeCode, getSeller, importShopProducts, ML_STATE_COOKIE, saveConnection } from "@/lib/mercado-livre";

/**
 * Volta do Mercado Livre (a URL de retorno do app no DevCenter): confere o
 * `state`, troca o código pelos tokens, guarda a loja e importa os anúncios
 * ativos para a live. Sempre volta para a página do pedido.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const orderId = state.split(".")[0] ?? "";
  const back = (q: string) => Response.redirect(new URL(`/pedidos/${encodeURIComponent(orderId)}?ml=${q}`, url), 303);

  const jar = await cookies();
  const expected = jar.get(ML_STATE_COOKIE)?.value;
  jar.delete({ name: ML_STATE_COOKIE, path: "/api/mercado-livre" });
  if (!orderId || !expected || !safeEqual(state, expected)) return back("erro");
  // A loja recusou no Mercado Livre: volta sem `code` (com `error`).
  if (!code || url.searchParams.get("error")) return back("recusado");

  const order = await getOrder(orderId);
  if (!order || order.kind !== "live" || !(await canRunLive(order))) return back("erro");
  // O criador aprovou a live com os produtos que estavam nela.
  if (!liveProductsOpen(order)) return back("fechada");
  try {
    const tokens = await exchangeCode(code);
    const seller = await getSeller(tokens.accessToken);
    await saveConnection(order.id, tokens, seller);
    const n = await importShopProducts(order);
    return back(n ? "ok" : "sem-produtos");
  } catch (err) {
    console.error(JSON.stringify({ event: "mercado_livre.connect_failed", orderId, error: String(err) }));
    return back("erro");
  }
}
