import { eq } from "drizzle-orm";
import { db } from "@/db";
import { creators, type Creator } from "@/db/schema";
import { canManageCreator } from "@/app/criador/access";
import { canManageOrder } from "@/lib/company";
import { listAllCreators, listOrders, type OrderView } from "@/lib/market";

/**
 * A área do criador (painel, pedidos, meu avatar e perfil) lê o avatar escolhido
 * do mesmo jeito: `?id=` na URL; sem ele, o primeiro avatar deste navegador e,
 * sem nenhum, o primeiro de demonstração. Só no servidor.
 */

export type CreatorArea =
  /** Nenhum avatar na lista (nem de demonstração). */
  | { kind: "none" }
  /** Avatar real de outro navegador: nada de pedidos, ganhos nem retrato. */
  | { kind: "foreign"; creator: Creator; listed: Creator[] }
  | { kind: "own"; creator: Creator; listed: Creator[] };

/** O primeiro valor de um parâmetro de busca, com tamanho de id. */
export function idParam(v: string | string[] | undefined): string | undefined {
  return (Array.isArray(v) ? v[0] : v)?.slice(0, 40) || undefined;
}

export async function loadCreatorArea(id: string | undefined): Promise<CreatorArea> {
  const all = await listAllCreators();
  // Sem login: só o navegador que cadastrou o avatar aprova e muda a licença (os de demo ficam abertos).
  const manageable = await Promise.all(all.map((c) => canManageCreator(c)));
  // A lista mostra os avatares deste navegador primeiro, depois os de demonstração;
  // criadores reais não aparecem para outros visitantes.
  const mine = all.filter((c, i) => manageable[i] && !c.demo);
  const listed = [...mine, ...all.filter((c) => c.demo)];
  const index = id ? all.findIndex((c) => c.id === id) : -1;
  const creator = index >= 0 ? all[index] : listed[0];
  if (!creator) return { kind: "none" };
  const own = index >= 0 ? manageable[index] : true;
  return own ? { kind: "own", creator, listed } : { kind: "foreign", creator, listed };
}

/**
 * Os pedidos do avatar que a área do criador mostra. O painel de um avatar de
 * demonstração é aberto a todos: nele, só os pedidos de quem olha (feitos neste
 * navegador ou pela empresa dele), a mesma regra de aprovar e recusar.
 */
export async function creatorOrders(creator: Pick<Creator, "id" | "demo">): Promise<OrderView[]> {
  const orders = await listOrders({ creatorId: creator.id });
  if (!creator.demo) return orders;
  const visible = await Promise.all(orders.map((o) => canManageOrder(o)));
  return orders.filter((_, i) => visible[i]);
}

/** Grava o perfil público e a licença de uma vez. Quem chama já conferiu o dono e os valores. */
export async function saveCreator(
  id: string,
  patch: Partial<
    Pick<
      Creator,
      | "name"
      | "bio"
      | "niches"
      | "voiceStyle"
      | "greeting"
      | "licenseMinuteCents"
      | "autoApprove"
      | "licenseActive"
      | "blockedCategories"
      | "avatarProviders"
      | "liveAvatar"
      | "anamVoiceId"
      | "anamStockVoiceId"
    >
  >,
): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  await db.update(creators).set(patch).where(eq(creators.id, id));
}
