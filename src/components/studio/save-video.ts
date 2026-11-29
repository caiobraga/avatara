"use client";

/**
 * Guarda um vídeo exportado em "Meus vídeos": abre o envio, manda o arquivo em
 * partes (8 MB cada), fecha e manda a capa. Devolve o id do vídeo.
 */

async function json<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Não deu para guardar o vídeo.");
  return data;
}

export async function saveVideo(
  video: Blob,
  thumb: Blob | null,
  meta: { creatorId: string; title: string; durationMs: number },
  onProgress: (fraction: number) => void,
): Promise<string> {
  const { id, partBytes } = await json<{ id: string; partBytes: number }>(
    await fetch("/api/videos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...meta, contentType: video.type, sizeBytes: video.size }),
    }),
  );
  const parts: { partNumber: number; etag: string }[] = [];
  const count = Math.max(1, Math.ceil(video.size / partBytes));
  for (let i = 0; i < count; i++) {
    const chunk = video.slice(i * partBytes, Math.min(video.size, (i + 1) * partBytes));
    let attempt = 0;
    for (;;) {
      try {
        parts.push(
          await json<{ partNumber: number; etag: string }>(
            await fetch(`/api/videos/${id}/parts?n=${i + 1}`, {
              method: "PUT",
              headers: { "Content-Type": "application/octet-stream" },
              body: chunk,
            }),
          ),
        );
        break;
      } catch (err) {
        // Uma queda de rede no meio: tenta a mesma parte mais duas vezes.
        if (++attempt >= 3) throw err;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
    onProgress((i + 1) / count);
  }
  await json(
    await fetch(`/api/videos/${id}/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts }),
    }),
  );
  if (thumb) {
    await fetch(`/api/videos/${id}/thumb`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: thumb }).catch(() => undefined);
  }
  return id;
}

/** A capa: o quadro do canvas, reduzido para 480 px de largura. */
export function thumbFrom(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const w = 480;
  const h = Math.round((canvas.height * w) / canvas.width);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d")?.drawImage(canvas, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.8));
}
