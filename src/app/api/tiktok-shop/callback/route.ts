import { cookies } from "next/headers";
import { safeEqual } from "@/lib/crypto";
import { canRunLive } from "@/lib/live-access";
import { getOrder, liveProductsOpen } from "@/lib/market";
import { exchangeCode, getAuthorizedShops, importShopProducts, saveConnection, TTS_STATE_COOKIE } from "@/lib/tiktok-shop";

/**
 * Volta do TikTok Shop (a URL de retorno do app no Partner Center):
 * confere o `state`, troca o código pelos tokens, guarda a loja e importa os
 * produtos ativos para a live. Sempre volta para a página do pedido.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code");
  const orderId = state.split(".")[0] ?? "";
  const back = (q: string) => Response.redirect(new URL(`/pedidos/${encodeURIComponent(orderId)}?tiktok=${q}`, url), 303);

  const jar = await cookies();
  const expected = jar.get(TTS_STATE_COOKIE)?.value;
  jar.delete({ name: TTS_STATE_COOKIE, path: "/api/tiktok-shop" });
  if (!orderId || !expected || !safeEqual(state, expected)) return back("erro");
  // A loja recusou no TikTok: volta "code=null&error=auth_denied".
  if (!code || code === "null" || url.searchParams.get("error")) return back("recusado");

  const order = await getOrder(orderId);
  if (!order || order.kind !== "live" || !(await canRunLive(order))) return back("erro");
  // O criador aprovou a live com os produtos que estavam nela.
  if (!liveProductsOpen(order)) return back("fechada");
  try {
    const tokens = await exchangeCode(code);
    const shops = await getAuthorizedShops(tokens.accessToken);
    // Uma live, uma loja: a primeira autorizada (a do Brasil, se houver).
    const shop = shops.find((s) => s.region === "BR") ?? shops[0] ?? null;
    await saveConnection(order.id, tokens, shop);
    if (shop) await importShopProducts(order);
    return back(shop ? "ok" : "sem-loja");
  } catch (err) {
    console.error(JSON.stringify({ event: "tiktok_shop.connect_failed", orderId, error: String(err) }));
    return back("erro");
  }
}
