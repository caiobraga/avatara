import { callerKey, withinBurstLimit } from "@/lib/guard";
import { CONSENT_UPLOAD_MAX_BYTES, ConsentError, submitConsent } from "@/lib/consent";

/**
 * Recebe o vídeo de consentimento (multipart: video, audio, frame e, se houver, body). O link é de
 * uso único: um segundo envio com o mesmo token é recusado em submitConsent.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ipHash = await callerKey();
  if (!(await withinBurstLimit(`consent:${ipHash ?? "anon"}`))) {
    return Response.json({ error: "Espere alguns segundos e tente de novo." }, { status: 429, headers: { "Retry-After": "10" } });
  }
  // Recusa antes de ler o corpo: o Worker não carrega um arquivo enorme na memória.
  const header = request.headers.get("content-length");
  const length = header ? Number(header) : NaN;
  if (!Number.isFinite(length)) return Response.json({ error: "O envio veio incompleto. Tente de novo." }, { status: 411 });
  if (length > CONSENT_UPLOAD_MAX_BYTES) {
    return Response.json({ error: "O vídeo precisa ter até 25 MB." }, { status: 413 });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "O envio veio incompleto. Tente de novo." }, { status: 400 });
  }
  const video = form.get("video");
  const audio = form.get("audio");
  const frame = form.get("frame");
  const body = form.get("body");
  if (!(video instanceof Blob) || !(frame instanceof Blob)) {
    return Response.json({ error: "Faltou o vídeo. Grave de novo." }, { status: 400 });
  }

  try {
    const result = await submitConsent(token, {
      video,
      audio: audio instanceof Blob && audio.size > 0 ? audio : null,
      frame,
      body: body instanceof Blob && body.size > 0 ? body : null,
      ipHash,
      userAgent: request.headers.get("user-agent"),
    });
    if (result.status === "rejected") return Response.json(result);
    const next = `/criador?id=${result.creatorId}`;
    return Response.json(
      result.status === "accepted" ? { status: "accepted", next, notice: result.notice } : { status: "review", next },
    );
  } catch (err) {
    if (err instanceof ConsentError) return Response.json({ error: err.message }, { status: 409 });
    console.error(JSON.stringify({ event: "consent.submit_failed", error: String(err) }));
    return Response.json({ error: "Não deu para conferir o vídeo agora. Tente de novo." }, { status: 500 });
  }
}
