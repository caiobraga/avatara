import * as z from "zod/v4";
import { canManageCreator } from "@/app/criador/access";
import { AnamError, anamConfigured, createPassthroughSessionToken } from "@/lib/anam";
import { callerKey, QuotaError, rejectCrossSite, refundQuota, takeQuota, withinBurstLimit } from "@/lib/guard";
import { getCreator, hasLiveVideo } from "@/lib/market";
import { getOutfit } from "@/lib/outfits";

const Body = z.object({ creatorId: z.string().min(1).max(60), outfitId: z.string().min(1).max(60).nullish() });
const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Sessão do estúdio: o avatar mexe a boca com a voz da própria pessoa (o
 * microfone vai para a Anam como áudio). Só o dono do avatar (ou qualquer um nos
 * de demonstração), com a licença ativa. Conta na mesma cota das salas ao vivo.
 */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  if (!anamConfigured()) return Response.json({ error: "Avatar realista não configurado." }, { status: 503 });
  const ip = await callerKey();
  if (!(await withinBurstLimit(`studio:${ip ?? "anon"}`))) {
    return Response.json(
      { error: "Espere alguns segundos para abrir o avatar de novo." },
      { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } },
    );
  }
  const creator = await getCreator(parsed.data.creatorId);
  if (!creator || !(await canManageCreator(creator))) {
    return Response.json({ error: "Só quem cadastrou o avatar grava com ele." }, { status: 403 });
  }
  if (creator.consentStatus !== "accepted" || !creator.licenseActive || !hasLiveVideo(creator)) {
    return Response.json({ error: "Este avatar não tem o vídeo ao vivo agora." }, { status: 409 });
  }
  let avatarId = creator.anamAvatarId;
  if (parsed.data.outfitId) {
    const outfit = await getOutfit(creator.id, parsed.data.outfitId);
    if (!outfit) return Response.json({ error: "Este visual não existe mais." }, { status: 404 });
    avatarId = outfit.anamAvatarId;
  }
  if (!avatarId) return Response.json({ error: "Este avatar não tem o vídeo ao vivo agora." }, { status: 409 });
  try {
    await takeQuota("live", ip);
  } catch (err) {
    if (err instanceof QuotaError) return Response.json({ error: err.message }, { status: 429 });
    throw err;
  }
  try {
    const sessionToken = await createPassthroughSessionToken({ avatarId });
    return Response.json({ sessionToken }, { headers: NO_STORE });
  } catch (err) {
    await refundQuota("live", ip).catch(() => undefined);
    const busy = err instanceof AnamError && err.status === 429;
    console.error(JSON.stringify({ event: "anam.passthrough_failed", creatorId: creator.id, error: String(err) }));
    return Response.json(
      { error: busy ? "Os avatares estão ocupados agora. Tente em alguns minutos." : "Não deu para abrir o avatar agora." },
      { status: busy ? 429 : 502 },
    );
  }
}
