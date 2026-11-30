"use client";

import { useActionState, useState } from "react";
import {
  createCreatorAction,
  restartConsentAction,
  revokeConsentAction,
  updateCreatorAction,
  type FormState,
} from "@/app/actions";
import { ActionButton, FormError, submitWith } from "@/components/client";
import type { Creator } from "@/db/schema";
import { MAX_BLOCKED, MAX_BLOCKED_LENGTH, SUGGESTED_BLOCKED, normalizeBlocked, sameCategory } from "@/lib/blocked";

const field =
  "w-full rounded-xl border border-black/10 bg-stone-50 px-3 py-2.5 outline-none focus:border-brand-2 focus:bg-white";

export function CreatorSettings({ creator, price }: { creator: Creator; price: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateCreatorAction, null);
  return (
    <div className="grid gap-3">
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
          <FormError message={state?.error} />
          {state?.ok && (
            <span role="status" className="text-sm text-emerald-700">
              {state.ok}
            </span>
          )}
        </div>
      </form>
      {/* Fora do formulário: o modal de confirmação tem um <form> próprio, e um form dentro de outro enviava o "Salvar". */}
      {!creator.demo && <ConsentControls creator={creator} />}
    </div>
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
        confirm={{
          title: "Revogar a licença de vez?",
          message: "Apagamos o seu rosto, a foto, o vídeo de consentimento e os visuais, e recusamos os pedidos esperando você. Não dá para desfazer.",
          confirmLabel: "Revogar e apagar",
          tone: "danger",
        }}
      />
    </div>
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

export function CreatorSignup({
  niches,
  realistic,
}: {
  niches: readonly string[];
  /** Anam ligada: um quadro do vídeo do criador vira o avatar realista ao vivo. */
  realistic: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createCreatorAction, null);
  return (
    <form action={action} onSubmit={submitWith(action)} className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Nome de criador
          <input name="name" required maxLength={60} className={field} placeholder="Ex.: Lu Beleza" />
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

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm">Seu avatar</legend>
        <p className="max-w-lg text-xs text-muted">
          Na próxima tela, você grava um vídeo curto, de 20 a 75 segundos: lê uma frase com o seu nome e um código, e depois fala
          um pouco, do seu jeito. Com ele nós fazemos o seu avatar ao vivo e o seu avatar dos vídeos de produto, com o
          seu rosto. A voz do avatar é uma voz padrão em português (feminina ou masculina), não a sua. Dá para gravar no celular pelo QR code.
        </p>
        {realistic && (
          <label className="grid max-w-xs gap-1 text-sm">
            Voz do avatar ao vivo
            <select name="gender" className={field} defaultValue="F">
              <option value="F">Feminina (pt-BR)</option>
              <option value="M">Masculina (pt-BR)</option>
            </select>
          </label>
        )}
      </fieldset>

      <fieldset className="grid gap-2 rounded-2xl bg-stone-50 p-4 text-sm">
        <legend className="px-1 font-semibold">Termos de licença do avatar (v2026-11-28)</legend>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="consentImage" className="mt-1" />
          <span>Sou a pessoa que vai aparecer no vídeo de consentimento e autorizo o uso do meu rosto e da minha voz, reproduzida por IA, como avatar de IA, só em lives e vídeos de produto contratados pelo Avatara.</span>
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
        <FormError message={state?.error} />
      </div>
    </form>
  );
}
