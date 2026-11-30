import * as z from "zod/v4";
import { canManageCreator } from "@/app/criador/access";
import { callerKey, rejectCrossSite, withinBurstLimit } from "@/lib/guard";
import { getCreator } from "@/lib/market";
import { startVideoUpload } from "@/lib/videos";
import { fail, NO_STORE } from "./_shared";

const Body = z.object({
  creatorId: z.string().min(1).max(60),
  title: z.string().max(200),
  contentType: z.string().max(100),
  sizeBytes: z.number().int().positive(),
  durationMs: z.number().nonnegative(),
});

/** Começa a guardar um vídeo exportado no estúdio (lib/videos.ts). As partes vão em /parts. */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  if (!(await withinBurstLimit(`video:${(await callerKey()) ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: NO_STORE });
  }
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  const creator = await getCreator(parsed.data.creatorId);
  if (!creator || !(await canManageCreator(creator))) {
    return Response.json({ error: "Só quem grava com o avatar guarda os vídeos dele." }, { status: 403 });
  }
  try {
    return Response.json(await startVideoUpload(parsed.data), { headers: NO_STORE });
  } catch (err) {
    return fail(err, "video.start_failed");
  }
}
