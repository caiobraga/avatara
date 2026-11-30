import * as z from "zod/v4";
import { canManageCreator } from "@/app/criador/access";
import { callerKey, rejectCrossSite, withinBurstLimit } from "@/lib/guard";
import { getCreator } from "@/lib/market";
import { generateOutfitDrafts, OutfitError } from "@/lib/outfits";

const Body = z.object({
  presetId: z.string().max(40).optional(),
  description: z.string().max(400).optional(),
  remove: z.array(z.string().max(20)).max(8).optional(),
  baseOutfitId: z.string().max(60).nullish(),
});
const NO_STORE = { "Cache-Control": "no-store" };

/** Gera 3 opções de roupa com IA para o dono do avatar escolher (lib/outfits.ts). */
export async function POST(request: Request, ctx: RouteContext<"/api/creators/[id]/outfits/drafts">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  if (!(await withinBurstLimit(`outfit-ai:${(await callerKey()) ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const creator = await getCreator(id);
  if (!creator || !(await canManageCreator(creator))) {
    return Response.json({ error: "Só quem cadastrou o avatar cria visuais." }, { status: 403 });
  }
  try {
    const drafts = await generateOutfitDrafts(creator, parsed.data);
    return Response.json({ drafts }, { headers: NO_STORE });
  } catch (err) {
    if (err instanceof OutfitError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
    console.error(JSON.stringify({ event: "outfit.drafts_failed", creatorId: id, error: String(err) }));
    return Response.json({ error: "A IA não conseguiu gerar agora. Tente de novo." }, { status: 500, headers: NO_STORE });
  }
}
