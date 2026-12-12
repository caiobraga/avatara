/**
 * Foto enviada num formulário: o campo com um arquivo de verdade e a
 * conferência pelo conteúdo (JPEG, PNG ou WebP, com teto de tamanho). Sem banco:
 * serve aos pedidos, à live e à área da empresa.
 */

const IMAGE_SIGNATURES: { type: string; ext: string; test: (b: Uint8Array) => boolean }[] = [
  { type: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x) },
  {
    type: "image/webp",
    ext: "webp",
    test: (b) => String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP",
  },
];

/** Um arquivo de verdade no campo (o navegador manda um vazio quando nada foi escolhido). */
export function pickedFile(v: FormDataEntryValue | null): Blob | null {
  return v instanceof Blob && v.size > 0 ? v : null;
}

/**
 * Confere a foto pelo conteúdo (os primeiros bytes), não pelo tipo que o
 * navegador diz: só JPEG, PNG ou WebP até `maxBytes`. O tipo devolvido é o que
 * vai para o R2, que serve a foto em URL pública.
 */
export async function checkImage(
  file: Blob,
  maxBytes: number,
): Promise<{ ok: true; type: string; ext: string } | { ok: false; error: string }> {
  if (file.size > maxBytes) {
    return { ok: false, error: `A foto passa de ${Math.round(maxBytes / 1024 / 1024)} MB. Mande uma menor.` };
  }
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const found = IMAGE_SIGNATURES.find((s) => s.test(head));
  if (!found) return { ok: false, error: "Mande uma foto em JPEG, PNG ou WebP." };
  return { ok: true, type: found.type, ext: found.ext };
}
