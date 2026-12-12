import { getCreator } from "@/lib/market";
import { callerKey, QuotaError, refundQuota, takeQuota, withinBurstLimit } from "@/lib/guard";
import { cloneCreatorVoice, VOICE_SAMPLE_MAX_BYTES } from "@/lib/voice";
import { crossSite, fail, NO_STORE, ownCreator } from "../recordings/owner";

/**
 * Clona a voz do criador (lib/voice.ts): `?creatorId=…&confirm=1`, com a
 * amostra em WAV no corpo (o navegador converte). Só o dono, com o
 * consentimento aceito, e a confirmação de que a voz é dele.
 */
export async function POST(request: Request) {
  if (crossSite(request)) return fail("Origem não permitida.", 403);
  const url = new URL(request.url);
  const owned = await ownCreator(String(url.searchParams.get("creatorId") ?? ""));
  const creator = owned ? await getCreator(owned.id) : null;
  if (!creator) return fail("Só o dono do avatar clona a voz.", 403);
  if (creator.consentStatus !== "accepted") return fail("Primeiro, o vídeo de consentimento precisa ser aceito.", 409);
  if (url.searchParams.get("confirm") !== "1") return fail("Confirme que a voz é sua.", 400);
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim();
  const size = Number(request.headers.get("content-length"));
  if (type !== "audio/wav") return fail("Mande a amostra em WAV.", 415);
  if (!(size > 10_000)) return fail("A amostra veio vazia ou curta demais.", 411);
  if (size > VOICE_SAMPLE_MAX_BYTES) return fail("A amostra é grande demais.", 413);
  if (!(await withinBurstLimit(`voice:${(await callerKey()) ?? "anon"}`))) {
    return fail("Espere alguns segundos e tente de novo.", 429);
  }
  try {
    await takeQuota("voice");
  } catch (err) {
    if (err instanceof QuotaError) return fail(err.message, 429);
    throw err;
  }
  const wav = new Blob([await request.arrayBuffer()], { type: "audio/wav" });
  if (wav.size > VOICE_SAMPLE_MAX_BYTES) return fail("A amostra é grande demais.", 413);
  try {
    const result = await cloneCreatorVoice(creator, wav);
    if (!result.live.ok && !result.videos.ok) await refundQuota("voice");
    return Response.json(result, { headers: NO_STORE });
  } catch (err) {
    await refundQuota("voice");
    console.error(JSON.stringify({ event: "voice.clone_failed", creatorId: creator.id, error: String(err) }));
    return fail("Não deu para clonar a voz agora. Tente de novo.", 500);
  }
}
