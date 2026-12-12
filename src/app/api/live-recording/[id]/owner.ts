import { canManageCreator } from "@/app/criador/access";
import { getOrder, type OrderView } from "@/lib/market";

export const NO_STORE = { "Cache-Control": "no-store" };

/** O pedido de "Gravar ao vivo com o meu avatar", se for do dono do avatar; senão null. */
export async function ownLiveRecord(id: string): Promise<OrderView | null> {
  const order = await getOrder(id);
  if (!order || order.format !== "live_record" || !order.selfUse || order.creator.demo) return null;
  return (await canManageCreator(order.creator)) ? order : null;
}
