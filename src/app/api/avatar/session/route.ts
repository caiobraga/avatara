import * as z from "zod/v4";
import { AnamError, anamConfigured, createSessionToken } from "@/lib/anam";
import { QuotaError, takeQuota } from "@/lib/guard";
import { getCreator } from "@/lib/market";

const Body = z.object({ creatorId: z.string().min(1).max(60) });

/**
 * Abre a sessão do avatar realista: devolve um token de uso único (2 min) para
 * o navegador. Cada sessão custa minutos da Anam, então há teto por IP e por dia.
 */
export async function POST(request: Request) {
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  if (!anamConfigured()) {
    return Response.json({ error: "Avatar realista não configurado.", fallback: true }, { status: 503 });
  }
  const creator = await getCreator(parsed.data.creatorId);
  if (!creator?.licenseActive || !creator.anamAvatarId || !creator.anamVoiceId) {
    return Response.json({ error: "Este avatar não tem vídeo ao vivo.", fallback: true }, { status: 404 });
  }
  try {
    await takeQuota("live");
    const sessionToken = await createSessionToken({
      name: creator.name,
      avatarId: creator.anamAvatarId,
      voiceId: creator.anamVoiceId,
    });
    return Response.json({ sessionToken }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof QuotaError) return Response.json({ error: err.message, fallback: true }, { status: 429 });
    const busy = err instanceof AnamError && err.status === 429;
    console.error(JSON.stringify({ event: "anam.session_failed", creatorId: creator.id, error: String(err) }));
    return Response.json(
      { error: busy ? "Os avatares estão ocupados agora." : "Não deu para abrir o vídeo ao vivo.", fallback: true },
      { status: busy ? 429 : 502 },
    );
  }
}
