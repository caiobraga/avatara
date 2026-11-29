import * as z from "zod/v4";
import { AnamError, anamConfigured, createSessionToken } from "@/lib/anam";
import { callerKey, QuotaError, rejectCrossSite, refundQuota, takeQuota, withinBurstLimit } from "@/lib/guard";
import { getCreator, hasLiveVideo } from "@/lib/market";

const Body = z.object({ creatorId: z.string().min(1).max(60) });

/**
 * Abre a sessão do avatar realista: devolve um token de curta duração (2 min) para
 * o navegador. Cada sessão custa minutos da Anam, então há teto por IP e por dia.
 */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  // Sem o Claude o avatar ainda fala a saudação em vídeo; as perguntas recebem o
  // aviso de manutenção da /api/chat. Sem a Anam, o cliente cai na reserva (voz do aparelho).
  if (!anamConfigured()) {
    return Response.json({ error: "Avatar realista não configurado.", fallback: true }, { status: 503 });
  }
  const ip = await callerKey();
  // A rajada vem antes de qualquer leitura no D1; o teto diário, depois do criador.
  if (!(await withinBurstLimit(`live:${ip ?? "anon"}`))) {
    return Response.json(
      { error: "Calma! Espere alguns segundos para abrir o vídeo de novo.", fallback: true },
      { status: 429, headers: { "Retry-After": "10" } },
    );
  }
  const creator = await getCreator(parsed.data.creatorId);
  if (!creator || !hasLiveVideo(creator)) {
    return Response.json({ error: "Este avatar não tem vídeo ao vivo.", fallback: true }, { status: 404 });
  }
  try {
    await takeQuota("live", ip);
  } catch (err) {
    if (err instanceof QuotaError) return Response.json({ error: err.message, fallback: true }, { status: 429 });
    throw err;
  }
  try {
    const sessionToken = await createSessionToken({
      name: creator.name,
      avatarId: creator.anamAvatarId,
      voiceId: creator.anamVoiceId,
    });
    return Response.json({ sessionToken }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    // A sessão não abriu: a cota volta para o visitante tentar de novo.
    await refundQuota("live", ip).catch(() => undefined);
    const busy = err instanceof AnamError && err.status === 429;
    console.error(JSON.stringify({ event: "anam.session_failed", creatorId: creator.id, error: String(err) }));
    return Response.json(
      { error: busy ? "Os avatares estão ocupados agora." : "Não deu para abrir o vídeo ao vivo.", fallback: true },
      { status: busy ? 429 : 502 },
    );
  }
}
