import { canManageCreator } from "@/app/criador/access";
import { callerKey, rejectCrossSite, withinBurstLimit } from "@/lib/guard";
import { getOrder } from "@/lib/market";
import { RECORDING_MAX_BYTES, RecordingError, releaseRecording, saveRecording, startRecording } from "@/lib/recording";
import { canManageOrder } from "@/lib/company";

/**
 * Gravação do vídeo do pedido pelo avatar da Anam (lib/recording.ts):
 * - POST abre a gravação e devolve o token da sessão, o token do envio e o roteiro;
 * - PUT recebe o vídeo (multipart: `video` e `thumbnail`), com o token no cabeçalho;
 * - DELETE desiste da gravação, para outra tentativa começar logo.
 * Só abre a gravação quem fez o pedido (este navegador ou a empresa dona dele) ou quem cadastrou o avatar.
 */

const NO_STORE = { "Cache-Control": "no-store" };

function fail(err: unknown, event: string, orderId: string): Response {
  if (err instanceof RecordingError) return Response.json({ error: err.message }, { status: err.status, headers: NO_STORE });
  console.error(JSON.stringify({ event, orderId, error: String(err) }));
  return Response.json({ error: "Não deu agora. Tente de novo." }, { status: 500, headers: NO_STORE });
}

/**
 * Quem pode gravar: quem fez o pedido (canManageOrder: este navegador ou a
 * empresa dona dele) ou o navegador que cadastrou o avatar. canManageCreator abre os avatares de demonstração para
 * todos, então num demo só quem fez o pedido grava.
 */
async function mayRecord(orderId: string): Promise<boolean> {
  const order = await getOrder(orderId);
  if (!order) return false;
  if (await canManageOrder(order)) return true;
  return !order.creator.demo && (await canManageCreator(order.creator));
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}

export async function POST(request: Request, ctx: RouteContext<"/api/orders/[id]/recording">) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const { id } = await ctx.params;
  if (!(await withinBurstLimit(`rec:${(await callerKey()) ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { ...NO_STORE, "Retry-After": "10" } });
  }
  if (!(await mayRecord(id))) {
    return Response.json({ error: "Só quem fez o pedido ou o criador do avatar grava este vídeo." }, { status: 403, headers: NO_STORE });
  }
  try {
    return Response.json(await startRecording(id), { headers: NO_STORE });
  } catch (err) {
    return fail(err, "recording.start_failed", id);
  }
}

export async function PUT(request: Request, ctx: RouteContext<"/api/orders/[id]/recording">) {
  if (!sameOrigin(request)) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  const { id } = await ctx.params;
  const recordingToken = request.headers.get("x-recording-token");
  if (!recordingToken) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  // Recusa antes de ler o corpo: o Worker não carrega um arquivo enorme na memória.
  const header = request.headers.get("content-length");
  const length = header ? Number(header) : NaN;
  if (!Number.isFinite(length)) return Response.json({ error: "Faltou o tamanho do envio." }, { status: 411 });
  if (length > RECORDING_MAX_BYTES + 3 * 1024 * 1024) {
    return Response.json({ error: "O vídeo gravado é grande demais." }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Pedido inválido." }, { status: 400 });
  }
  const video = form.get("video");
  const thumbnail = form.get("thumbnail");
  if (!(video instanceof Blob)) return Response.json({ error: "Faltou o vídeo." }, { status: 400 });
  try {
    await saveRecording({
      orderId: id,
      recordingToken,
      video,
      thumbnail: thumbnail instanceof Blob ? thumbnail : null,
    });
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (err) {
    return fail(err, "recording.save_failed", id);
  }
}

export async function DELETE(request: Request, ctx: RouteContext<"/api/orders/[id]/recording">) {
  if (!sameOrigin(request)) return Response.json({ error: "Origem não permitida." }, { status: 403 });
  const { id } = await ctx.params;
  const recordingToken = request.headers.get("x-recording-token");
  if (!recordingToken) return Response.json({ error: "Pedido inválido." }, { status: 400 });
  await releaseRecording(id, recordingToken).catch((err) =>
    console.error(JSON.stringify({ event: "recording.release_failed", orderId: id, error: String(err) })),
  );
  return new Response(null, { status: 204 });
}
