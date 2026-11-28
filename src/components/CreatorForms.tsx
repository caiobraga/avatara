"use client";

import { useActionState, useState } from "react";
import { createCreatorAction, updateCreatorAction, type FormState } from "@/app/actions";
import { FormError, submitWith } from "@/components/client";
import type { Creator } from "@/db/schema";
import { MAX_BLOCKED, MAX_BLOCKED_LENGTH, SUGGESTED_BLOCKED, normalizeBlocked, sameCategory } from "@/lib/blocked";

const field =
  "w-full rounded-xl border border-black/10 bg-stone-50 px-3 py-2.5 outline-none focus:border-brand-2 focus:bg-white";

const MAX_PHOTO_BYTES = 4_500_000; // limite da Anam; o servidor confere de novo

export function CreatorSettings({ creator, price }: { creator: Creator; price: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateCreatorAction, null);
  return (
    <form action={action} onSubmit={submitWith(action)} className="grid gap-3">
      <input type="hidden" name="id" value={creator.id} />
      <label className="grid gap-1 text-sm">
        Preço por vídeo
        <input name="price" defaultValue={price} inputMode="decimal" className={field} />
      </label>
      <BlockedCategoriesPicker initial={creator.blockedCategories} />
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="autoApprove" defaultChecked={creator.autoApprove} className="mt-1" />
        <span>Pré-aprovar roteiros que passam na revisão (o vídeo sai logo após o pagamento)</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="licenseActive" defaultChecked={creator.licenseActive} className="mt-1" />
        <span>
          Licença ativa. Desmarque para tirar o avatar da vitrine na hora; nenhum vídeo novo é gerado.
        </span>
      </label>
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-full bg-ink px-5 py-2 text-sm font-medium text-white disabled:opacity-50">
          {pending ? "Salvando…" : "Salvar"}
        </button>
        <FormError message={state?.error} />
        {state?.ok && (
          <span role="status" className="text-sm text-emerald-700">
            {state.ok}
          </span>
        )}
      </div>
    </form>
  );
}

/**
 * "Não divulgo": chips para tocar e um campo para outra categoria. Cada
 * categoria marcada vai num campo `blocked` próprio, sem vírgulas.
 */
function BlockedCategoriesPicker({ initial = [] }: { initial?: readonly string[] }) {
  const [items, setItems] = useState<string[]>(() => normalizeBlocked(initial));
  const [draft, setDraft] = useState("");
  const has = (c: string) => items.some((i) => sameCategory(i, c));
  const full = items.length >= MAX_BLOCKED;
  const toggle = (c: string) =>
    setItems(has(c) ? items.filter((i) => !sameCategory(i, c)) : normalizeBlocked([...items, c]));
  const add = () => {
    if (draft.trim()) setItems(normalizeBlocked([...items, draft]));
    setDraft("");
  };
  const custom = items.filter((i) => !SUGGESTED_BLOCKED.some((s) => sameCategory(s, i)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm">Não divulgo</legend>
      {items.map((i) => (
        <input key={i} type="hidden" name="blocked" value={i} />
      ))}
      <div className="flex flex-wrap gap-2">
        {[...SUGGESTED_BLOCKED, ...custom].map((c) => {
          const on = has(c);
          return (
            <button
              type="button"
              key={c}
              aria-pressed={on}
              disabled={!on && full}
              onClick={() => toggle(c)}
              className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm ring-1 transition disabled:opacity-40 ${
                on ? "bg-ink text-white ring-ink" : "bg-white ring-black/10 hover:ring-black/30"
              }`}
            >
              <span aria-hidden>{on ? "✕" : "+"}</span> {c}
            </button>
          );
        })}
      </div>
      <div className="flex max-w-md gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          maxLength={MAX_BLOCKED_LENGTH}
          disabled={full}
          aria-label="Outra categoria que você não divulga"
          placeholder="Outra categoria"
          className={field}
        />
        <button
          type="button"
          onClick={add}
          disabled={full || !draft.trim()}
          className="shrink-0 rounded-xl bg-white px-4 text-sm font-medium ring-1 ring-black/10 disabled:opacity-40"
        >
          Adicionar
        </button>
      </div>
      <p className="text-xs text-muted">
        {full
          ? `Você marcou ${MAX_BLOCKED}, o máximo.`
          : "Toque para marcar. Apostas, armas, tabaco e as outras proibidas já ficam de fora para todos."}
      </p>
    </fieldset>
  );
}

export interface LookOption {
  id: string;
  name: string;
  image: string;
}

export function CreatorSignup({
  niches,
  looks,
  voices,
  realistic,
}: {
  niches: readonly string[];
  looks: LookOption[];
  voices: { id: string; name: string; gender: string | null }[];
  /** Anam ligada: a foto do criador vira um avatar realista. */
  realistic: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createCreatorAction, null);
  const [look, setLook] = useState<LookOption | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState("");
  return (
    <form action={action} onSubmit={submitWith(action)} className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Nome de criador
          <input name="name" required maxLength={60} className={field} placeholder="Ex.: Lu Beleza" />
        </label>
        <label className="grid gap-1 text-sm">
          @ nas redes
          <input name="handle" required className={field} placeholder="@lubeleza" />
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">
          Bio curta
          <input name="bio" maxLength={160} className={field} placeholder="O que você mostra e para quem" />
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">
          Seu jeito de falar (vai para os roteiros)
          <textarea name="voiceStyle" required rows={2} className={field} placeholder="Ex.: animada, fala rápido, chama todo mundo de amiga" />
        </label>
        <label className="grid gap-1 text-sm">
          Preço por vídeo
          <input name="price" required inputMode="decimal" className={field} placeholder="R$ 150,00" />
        </label>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm">Nichos</legend>
        <div className="flex flex-wrap gap-2">
          {niches.map((n) => (
            <label key={n} className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm capitalize ring-1 ring-black/10">
              <input type="checkbox" name="niches" value={n} /> {n}
            </label>
          ))}
        </div>
      </fieldset>

      <BlockedCategoriesPicker />

      {realistic ? (
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm">Seu avatar realista</legend>
          <div className="flex flex-wrap items-center gap-4">
            <label className="group relative grid size-32 cursor-pointer place-items-center overflow-hidden rounded-3xl bg-gradient-to-br from-[#dbe4ff] to-[#f3d9fa] ring-1 ring-black/10 focus-within:ring-2 focus-within:ring-brand-2 focus-within:ring-offset-2">
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element -- pré-visualização local da foto
                <img src={preview} alt="Sua foto" className="size-full object-cover" />
              ) : (
                <span className="px-3 text-center text-xs font-medium text-ink/60">Toque para escolher a foto</span>
              )}
              <input
                type="file"
                name="photo"
                accept="image/jpeg,image/png,image/webp"
                required
                aria-label="Escolher sua foto"
                aria-describedby={photoError ? "foto-erro foto-ajuda" : "foto-ajuda"}
                aria-invalid={photoError ? true : undefined}
                className="absolute inset-0 cursor-pointer opacity-0"
                onChange={(e) => {
                  const input = e.target;
                  const f = input.files?.[0];
                  // Barra aqui o que o servidor recusaria: acima do limite do corpo, a página nem chega à action.
                  const problem =
                    f && f.size > MAX_PHOTO_BYTES
                      ? "A foto precisa ter até 4,5 MB."
                      : f && !/^image\/(jpeg|png|webp)$/.test(f.type)
                        ? "Envie a foto em JPG, PNG ou WebP."
                        : "";
                  input.setCustomValidity(problem);
                  setPhotoError(problem);
                  if (problem) {
                    input.reportValidity();
                    input.value = "";
                  }
                  setPreview((old) => {
                    if (old) URL.revokeObjectURL(old);
                    return f && !problem ? URL.createObjectURL(f) : null;
                  });
                }}
              />
            </label>
            <div id="foto-ajuda" className="max-w-sm space-y-2 text-xs text-muted">
              {photoError && (
                <p id="foto-erro" role="alert" className="font-medium text-red-700">
                  {photoError} Escolha outra foto.
                </p>
              )}
              <p>Foto sua, de frente, com um só rosto, boa luz e fundo simples. JPG, PNG ou WebP, até 4,5 MB.</p>
              <p>Em menos de um minuto ela vira o seu avatar realista, que fala ao vivo em português.</p>
            </div>
          </div>
          <label className="grid max-w-xs gap-1 text-sm">
            Voz do avatar
            <select name="gender" className={field} defaultValue="F">
              <option value="F">Feminina (pt-BR)</option>
              <option value="M">Masculina (pt-BR)</option>
            </select>
          </label>
        </fieldset>
      ) : (
      <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm">Seu avatar</legend>
          {looks.length > 0 ? (
            <>
              <p className="text-xs text-stone-500">
                Na demo, escolha um avatar licenciado da HeyGen. No produto, você grava 2 minutos de vídeo e a
                HeyGen cria o seu avatar (Digital Twin), só com o seu consentimento.
              </p>
              <input type="hidden" name="heygenAvatarId" value={look?.id ?? ""} />
              <input type="hidden" name="lookImageUrl" value={look?.image ?? ""} />
              <div className="grid max-h-72 grid-cols-4 gap-2 overflow-y-auto p-1 sm:grid-cols-6">
                {looks.map((l) => (
                  <button
                    type="button"
                    key={l.id}
                    onClick={() => setLook(l)}
                    aria-pressed={look?.id === l.id}
                    className={`overflow-hidden rounded-xl ring-2 outline-none focus-visible:ring-brand-2 ${look?.id === l.id ? "ring-brand-2" : "ring-transparent"}`}
                    title={l.name}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- prévia externa da HeyGen */}
                    <img src={l.image} alt={l.name} className="aspect-square w-full object-cover" />
                  </button>
                ))}
              </div>
              {voices.length > 0 && (
                <label className="grid gap-1 text-sm">
                  Voz em português
                  <select name="voiceId" className={field} defaultValue="">
                    <option value="">Voz padrão do avatar</option>
                    {voices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                        {v.gender ? ` (${v.gender})` : ""}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          ) : (
            <label className="grid gap-1 text-sm">
              Link https de uma foto sua, de frente (a HeyGen anima a foto)
              <input name="imageUrl" type="url" className={field} placeholder="https://..." />
            </label>
          )}
        </fieldset>
      )}

      <fieldset className="grid gap-2 rounded-2xl bg-stone-50 p-4 text-sm">
        <legend className="px-1 font-semibold">Termos de licença do avatar (v2026-11-28)</legend>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentImage" className="mt-1" />
          <span>Sou a pessoa da foto e autorizo o uso do meu rosto e de uma voz sintética, como avatar de IA, só em lives e vídeos de produto contratados pelo Avatara.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentApproval" className="mt-1" />
          <span>Sei que posso recusar qualquer roteiro e tirar meu avatar da vitrine a qualquer momento.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentLabel" className="mt-1" />
          <span>Concordo que todo vídeo leva o selo de IA e #publi, para quem assiste saber que é publicidade.</span>
        </label>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="rounded-full bg-brand px-6 py-3 font-semibold text-white disabled:opacity-50">
          {pending ? "Criando…" : "Entrar na vitrine"}
        </button>
        <FormError message={state?.error} />
      </div>
    </form>
  );
}
