"use client";

import { useActionState, useState } from "react";
import {
  createCreatorAction,
  restartConsentAction,
  revokeConsentAction,
  updateCreatorAction,
  type FormState,
} from "@/app/actions";
import { ActionButton } from "@/components/client";
import type { Creator } from "@/db/schema";

const field =
  "w-full rounded-xl border border-black/10 bg-stone-50 px-3 py-2.5 outline-none focus:border-brand-2 focus:bg-white";

export function CreatorSettings({ creator, price }: { creator: Creator; price: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateCreatorAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="id" value={creator.id} />
      <label className="grid gap-1 text-sm">
        Preço por vídeo
        <input name="price" defaultValue={price} inputMode="decimal" className={field} />
      </label>
      <label className="grid gap-1 text-sm">
        Não divulgo (separe por vírgula)
        <input name="blocked" defaultValue={creator.blockedCategories.join(", ")} className={field} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="autoApprove" defaultChecked={creator.autoApprove} className="mt-1" />
        <span>Pré-aprovar roteiros que passam na revisão (o vídeo sai logo após o pagamento)</span>
      </label>
      {creator.consentStatus === "accepted" ? (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="licenseActive" defaultChecked={creator.licenseActive} className="mt-1" />
          <span>
            Licença ativa. Desmarque para pausar: o avatar sai da vitrine na hora e nenhum vídeo novo é gerado.
          </span>
        </label>
      ) : (
        <p className="text-sm text-stone-500">
          {creator.consentStatus === "pending"
            ? "A licença fica ativa quando o seu vídeo de consentimento passar."
            : "Licença revogada: o seu rosto foi apagado e o avatar não volta."}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button disabled={pending} className="rounded-full bg-ink px-5 py-2 text-sm font-medium text-white disabled:opacity-50">
          {pending ? "Salvando…" : "Salvar"}
        </button>
        {state?.error && <span className="text-sm text-red-700">{state.error}</span>}
        {state?.ok && <span className="text-sm text-emerald-700">{state.ok}</span>}
      </div>
      {!creator.demo && <ConsentControls creator={creator} />}
    </form>
  );
}

/** Gravar o consentimento (se falta) ou revogar a licença de vez (diferente de pausar). */
function ConsentControls({ creator }: { creator: Creator }) {
  if (creator.consentStatus === "pending") {
    return (
      <div className="grid gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">
        <p>Falta o vídeo de consentimento: até lá, o avatar não aparece para ninguém.</p>
        <ActionButton action={restartConsentAction.bind(null, creator.id)} label="Gravar o vídeo agora" variant="primary" />
      </div>
    );
  }
  if (creator.consentStatus !== "accepted") return null;
  return (
    <div className="grid gap-2 border-t border-black/5 pt-3 text-xs text-stone-500">
      <p>
        Revogar é diferente de pausar: apagamos o seu rosto, a foto e o vídeo de consentimento, e recusamos os pedidos
        esperando você. Os vídeos já entregues continuam com os vendedores. Não dá para desfazer.
      </p>
      <ActionButton
        action={revokeConsentAction.bind(null, creator.id)}
        label="Revogar a licença e apagar meu rosto"
        variant="danger"
        confirmText="Revogar de vez? O seu rosto é apagado e o avatar não volta."
      />
    </div>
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
  return (
    <form action={action} className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Nome de criador
          <input name="name" required className={field} placeholder="Ex.: Lu Beleza" />
        </label>
        <label className="grid gap-1 text-sm">
          Nome completo (você vai dizer no vídeo)
          <input name="fullName" required autoComplete="name" className={field} placeholder="Ex.: Luana Souza Lima" />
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
        <label className="grid gap-1 text-sm">
          Não divulgo (separe por vírgula)
          <input name="blocked" className={field} placeholder="Ex.: bebidas alcoólicas, suplementos" />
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

      {realistic ? (
        <fieldset className="grid gap-3">
          <legend className="mb-1 text-sm">Seu avatar realista</legend>
          <p className="max-w-lg text-xs text-muted">
            Na próxima tela, você grava um vídeo de até 30 segundos lendo uma frase com o seu nome e um código. Uma
            imagem desse vídeo vira o seu avatar realista: assim, só você licencia o seu rosto. Dá para gravar no celular
            pelo QR code.
          </p>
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
                Na demo, escolha um avatar licenciado da HeyGen para os vídeos. Na próxima tela, você grava o vídeo de
                consentimento, e sem ele o avatar não entra na vitrine.
              </p>
              <input type="hidden" name="heygenAvatarId" value={look?.id ?? ""} />
              <input type="hidden" name="lookImageUrl" value={look?.image ?? ""} />
              <div className="grid max-h-72 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6">
                {looks.map((l) => (
                  <button
                    type="button"
                    key={l.id}
                    onClick={() => setLook(l)}
                    className={`overflow-hidden rounded-xl ring-2 ${look?.id === l.id ? "ring-brand-2" : "ring-transparent"}`}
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
            <p className="text-xs text-stone-500">
              Na próxima tela, você grava o vídeo de consentimento. Uma imagem dele vira a foto que a HeyGen anima.
            </p>
          )}
        </fieldset>
      )}

      <fieldset className="grid gap-2 rounded-2xl bg-stone-50 p-4 text-sm">
        <legend className="px-1 font-semibold">Termos de licença do avatar (v2026-11-28)</legend>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentImage" className="mt-1" />
          <span>Sou a pessoa que vai aparecer no vídeo de consentimento e autorizo o uso do meu rosto e de uma voz sintética, como avatar de IA, só em lives e vídeos de produto contratados pelo Avatara.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentApproval" className="mt-1" />
          <span>Sei que posso recusar qualquer roteiro, pausar a licença e também revogá-la, e aí o meu rosto é apagado.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentLabel" className="mt-1" />
          <span>Concordo que todo vídeo leva o selo de IA e #publi, para quem assiste saber que é publicidade.</span>
        </label>
      </fieldset>

      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="rounded-full bg-brand px-6 py-3 font-semibold text-white disabled:opacity-50">
          {pending ? "Criando…" : "Continuar para o vídeo"}
        </button>
        {state?.error && <span className="text-sm text-red-700">{state.error}</span>}
      </div>
    </form>
  );
}
