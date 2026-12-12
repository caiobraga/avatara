"use client";

/**
 * As ferramentas da página de uma gravação (/criador/videos/[id]): mudar o
 * nome, editar (o editor do vídeo, com "Salvar no site", que troca o arquivo
 * pela versão editada) e apagar.
 */
import { useRouter } from "next/navigation";
import { useActionState, useState, useTransition } from "react";
import { deleteRecordingAction, renameRecordingAction, type FormState } from "@/app/actions";
import { FormError } from "@/components/client";
import { VideoEditor } from "@/components/orders/VideoTools";
import { buttonClass, inputClass, labelClass } from "@/components/kit";

export function RenameRecording({ id, title }: { id: string; title: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(renameRecordingAction, null);
  return (
    <form action={action} className="grid gap-2">
      <input type="hidden" name="id" value={id} />
      <label className="grid gap-1.5">
        <span className={labelClass}>Nome do vídeo</span>
        <div className="flex flex-wrap gap-2">
          <input name="title" defaultValue={title} maxLength={80} className={`${inputClass} min-w-0 flex-1`} />
          <button type="submit" disabled={pending} className={buttonClass("ghost", "sm")}>
            {pending ? "Salvando…" : "Salvar o nome"}
          </button>
        </div>
      </label>
      <FormError message={state?.error} />
      {state?.ok && <p className="text-sm text-emerald-700">{state.ok}</p>}
    </form>
  );
}

/** O editor, salvando a versão editada no lugar da gravação. */
export function EditRecording({ id }: { id: string }) {
  const router = useRouter();
  // Muda a cada versão salva: o editor recomeça com o vídeo novo.
  const [version, setVersion] = useState(0);
  async function save(file: Blob, seconds: number): Promise<string | null> {
    const res = await fetch(`/api/recordings/${id}?seconds=${Math.round(seconds)}`, {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    }).catch(() => null);
    if (!res) return "A conexão caiu no envio. Tente de novo.";
    if (!res.ok) return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Não deu para salvar.";
    router.refresh();
    setTimeout(() => setVersion((v) => v + 1), 1500);
    return null;
  }
  return <VideoEditor key={version} src={`/api/recordings/${id}/video?v=${version}`} captionText="" onSave={save} />;
}

export function DeleteRecording({ id, label = "Apagar este vídeo" }: { id: string; label?: string }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} className={buttonClass("ghost", "sm")}>
        {label}
      </button>
    );
  }
  return (
    <div className="grid gap-2">
      <p className="text-sm text-ink">Apagar de vez? O vídeo sai do site e não dá para recuperar.</p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const r = await deleteRecordingAction(id);
              if (r?.error) setError(r.error);
            })
          }
          className={buttonClass("primary", "sm")}
        >
          {pending ? "Apagando…" : "Sim, apagar"}
        </button>
        <button type="button" disabled={pending} onClick={() => setAsking(false)} className={buttonClass("ghost", "sm")}>
          Não
        </button>
      </div>
      {error && <p className="text-sm text-rose-700">{error}</p>}
    </div>
  );
}
