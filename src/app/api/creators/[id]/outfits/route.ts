import { canManageCreator } from "@/app/criador/access";
import { callerKey, rejectCrossSite, withinBurstLimit } from "@/lib/guard";
import { getCreator } from "@/lib/market";
import { createOutfitFromDraft, deleteOutfit, OutfitError } from "@/lib/outfits";

/**
 * Visuais do avatar (lib/outfits.ts), só para o dono:
 * - POST (JSON `{ draftId, name }`) cria um visual a partir de uma roupa gerada por IA (rota drafts);
 * - DELETE ?outfitId=… apaga um visual (Anam, R2 e banco).
 */

const NO_STORE = { "Cache-Control": "no-store" };

/** O DELETE vem sem corpo: confere só a origem. */
function crossSite(request: Request): Response | null {
  const origin = request.headers.get("origin");
  return origin && origin !== new URL(request.url).origin
    ? Response.json({ error: "Origem não permitida." }, { status: 403 })
    : null;
}

async function owned(id: string) {
  const creator = await getCreator(id);
  return creator && (await canManageCreator(creator)) ? creator : null;
}

export async function POST(request: Request, ctx: RouteContext<"/api/creators/[id]/outfits">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  if (!(await withinBurstLimit(`outfit:${(await callerKey()) ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } });
  }
  const creator = await owned(id);
  if (!creator) return Response.json({ error: "Só quem cadastrou o avatar cria visuais." }, { status: 403 });
  try {
    const body = (await request.json().catch(() => null)) as { draftId?: unknown; name?: unknown } | null;
    if (typeof body?.draftId !== "string") return Response.json({ error: "Pedido inválido." }, { status: 400 });
    const outfit = await createOutfitFromDraft(creator, { draftId: body.draftId, name: typeof body.name === "string" ? body.name : "" });
    return Response.json(
      { outfit: { id: outfit.id, name: outfit.name, imageUrl: outfit.imageUrl, previewVideoUrl: outfit.previewVideoUrl } },
      { headers: NO_STORE },
    );
  } catch (err) {
    if (err instanceof OutfitError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "outfit.create_failed", creatorId: id, error: String(err) }));
    return Response.json({ error: "Não deu agora. Tente de novo." }, { status: 500, headers: NO_STORE });
  }
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/creators/[id]/outfits">) {
  const blocked = crossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  const outfitId = new URL(request.url).searchParams.get("outfitId");
  if (!outfitId) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const creator = await owned(id);
  if (!creator) return Response.json({ error: "Só quem cadastrou o avatar apaga visuais." }, { status: 403 });
  const done = await deleteOutfit(creator.id, outfitId);
  return Response.json({ ok: done }, { status: done ? 200 : 404, headers: NO_STORE });
}
