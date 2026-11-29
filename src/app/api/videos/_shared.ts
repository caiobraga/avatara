import { VideoError } from "@/lib/videos";

/** Respostas e conferências comuns às rotas de /api/videos. */
export const NO_STORE = { "Cache-Control": "no-store" };

export function crossSite(request: Request): Response | null {
  const origin = request.headers.get("origin");
  return origin && origin !== new URL(request.url).origin ? Response.json({ error: "Origem não permitida." }, { status: 403 }) : null;
}

export function fail(err: unknown, event: string): Response {
  if (err instanceof VideoError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
  console.error(JSON.stringify({ event, error: String(err) }));
  return Response.json({ error: "Não deu agora. Tente de novo." }, { status: 500, headers: NO_STORE });
}
