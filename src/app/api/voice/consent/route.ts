import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { creatorConsents } from "@/db/schema";
import { streamBlob } from "@/lib/media";
import { fail, ownCreator } from "../../recordings/owner";

/**
 * O vídeo de consentimento aceito do criador, só para o navegador dele: a tela
 * "Sua voz" tira dele a amostra da voz (o áudio vira WAV no navegador).
 */
export async function GET(request: Request) {
  const creator = await ownCreator(String(new URL(request.url).searchParams.get("creatorId") ?? ""));
  if (!creator) return fail("Não encontrado.", 404);
  const [consent] = await db
    .select({ videoKey: creatorConsents.videoKey })
    .from(creatorConsents)
    .where(
      and(eq(creatorConsents.creatorId, creator.id), eq(creatorConsents.status, "accepted"), isNotNull(creatorConsents.videoKey)),
    )
    .orderBy(desc(creatorConsents.createdAt))
    .limit(1);
  const blob = consent?.videoKey ? await streamBlob(consent.videoKey) : null;
  if (!blob) return fail("O vídeo de consentimento não está mais guardado.", 404);
  return new Response(blob.body, {
    headers: { "Content-Type": blob.contentType, "Content-Length": String(blob.size), "Cache-Control": "private, no-store" },
  });
}
