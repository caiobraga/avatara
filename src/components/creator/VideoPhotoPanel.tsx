"use client";

/**
 * "Foto para os vídeos" (lib/video-photo.ts): o criador manda uma foto nítida do
 * rosto. O navegador confere o tamanho, reduz para JPEG (até 2048 px) e manda
 * para /api/video-photo. Com a foto salva: "Usar também no avatar ao vivo" (vira
 * a prévia do visual, lib/look.ts) e "Tirar a foto".
 */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { removeVideoPhotoAction, videoPhotoToLookAction } from "@/app/actions";
import { buttonClass, fileInputClass, hintClass } from "@/components/kit";

/** Lado menor mínimo: abaixo disso o rosto sai mole em qualquer modelo. */
const MIN_SIDE = 900;
const MAX_SIDE = 2048;

async function toJpeg(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bitmap.width * scale);
  c.height = Math.round(bitmap.height * scale);
  c.getContext("2d")!.drawImage(bitmap, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.92));
  if (!blob) throw new Error("Não deu para ler esta foto.");
  return { blob, width: bitmap.width, height: bitmap.height };
}

export function VideoPhotoPanel({ creatorId, photoUrl }: { creatorId: string; photoUrl: string | null }) {
  const router = useRouter();
  const [picked, setPicked] = useState<{ blob: Blob; url: string; small: boolean } | null>(null);
  const [itsMe, setItsMe] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  async function pick(file: File | undefined) {
    setError(null);
    setMessage(null);
    if (!file) return;
    try {
      const out = await toJpeg(file);
      if (Math.min(out.width, out.height) < 600) {
        setPicked(null);
        setError("Esta foto é pequena demais. Tire uma com a câmera traseira do celular.");
        return;
      }
      setPicked({ blob: out.blob, url: URL.createObjectURL(out.blob), small: Math.min(out.width, out.height) < MIN_SIDE });
    } catch {
      setError("Não deu para abrir esta foto. Mande em JPEG ou PNG.");
    }
  }

  async function save() {
    if (!picked) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/video-photo?creatorId=${encodeURIComponent(creatorId)}&itsMe=1`, {
        method: "POST",
        headers: { "Content-Type": "image/jpeg" },
        body: picked.blob,
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Não deu para guardar a foto.");
      setPicked(null);
      setItsMe(false);
      setMessage("Foto salva: os próximos vídeos partem dela.");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu para guardar a foto.");
    } finally {
      setSaving(false);
    }
  }

  function act(fn: () => Promise<{ ok?: string; error?: string } | null>) {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const r = await fn();
      if (r?.error) setError(r.error);
      else if (r?.ok) setMessage(r.ok);
    });
  }

  return (
    <div className="grid gap-4">
      <ul className="list-disc space-y-0.5 pl-5 text-sm text-ink">
        <li>Câmera traseira do celular, de frente, na altura dos olhos.</li>
        <li>Luz de frente (uma janela, de dia). Nada de luz forte atrás de você.</li>
        <li>Rosto inteiro à mostra: sem mão, óculos escuros ou boné. Do peito para cima.</li>
      </ul>
      {photoUrl && !picked && (
        <div className="flex flex-wrap items-start gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element -- foto no R2 */}
          <img src={photoUrl} alt="A sua foto para os vídeos" className="h-48 w-auto rounded-2xl object-cover ring-1 ring-black/5" />
          <div className="grid gap-2">
            <p className="text-sm text-ink">Os vídeos com IA partem desta foto.</p>
            <button
              type="button"
              disabled={pending}
              onClick={() => act(() => videoPhotoToLookAction(creatorId))}
              className={buttonClass("primary", "sm")}
            >
              Usar também no avatar ao vivo
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => act(() => removeVideoPhotoAction(creatorId))}
              className={buttonClass("ghost", "sm")}
            >
              Tirar a foto
            </button>
          </div>
        </div>
      )}
      <label className="grid gap-1 text-sm font-medium text-ink">
        {photoUrl ? "Trocar a foto" : "Escolher a foto"}
        <input type="file" accept="image/*" className={fileInputClass} onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {picked && (
        <div className="grid gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- prévia local */}
          <img src={picked.url} alt="Prévia da foto" className="h-48 w-auto justify-self-start rounded-2xl object-cover" />
          {picked.small && (
            <p className="text-sm text-amber-800">A foto é pequena: o rosto pode sair menos parecido. Se puder, tire outra.</p>
          )}
          <label className="flex items-start gap-2 text-sm text-ink">
            <input type="checkbox" checked={itsMe} onChange={(e) => setItsMe(e.target.checked)} className="mt-1" />
            Sou eu nesta foto, a mesma pessoa do vídeo de consentimento.
          </label>
          <button type="button" disabled={!itsMe || saving} onClick={save} className={buttonClass("primary", "sm")}>
            {saving ? "Salvando…" : "Salvar a foto"}
          </button>
        </div>
      )}
      {message && <p className="text-sm text-emerald-800">{message}</p>}
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <p className={hintClass}>
        É o que mais faz o vídeo se parecer com você. A foto vai para o modelo que faz cada vídeo (e para a Anam, se usar no avatar ao vivo).
      </p>
    </div>
  );
}
