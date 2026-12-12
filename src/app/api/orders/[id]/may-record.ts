import { canManageCreator } from "@/app/criador/access";
import { canManageOrder } from "@/lib/company";
import { getOrder } from "@/lib/market";

/**
 * Quem pode gravar o vídeo do pedido, ou pôr o selo no vídeo que a Anam
 * renderizou: quem fez o pedido (canManageOrder: este navegador ou a empresa
 * dona dele) ou o navegador que cadastrou o avatar. canManageCreator abre os
 * avatares de demonstração para todos, então num demo só quem fez o pedido grava.
 * Usado por /api/orders/[id]/recording e /api/orders/[id]/render.
 */
export async function mayRecord(orderId: string): Promise<boolean> {
  const order = await getOrder(orderId);
  if (!order) return false;
  if (await canManageOrder(order)) return true;
  return !order.creator.demo && (await canManageCreator(order.creator));
}
