"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  createCreatorAction,
  newFaceAction,
  restartConsentAction,
  revokeConsentAction,
  updateCreatorAction,
  type FormState,
} from "@/app/actions";
import { ActionButton, submitWith } from "@/components/client";
import {
  Badge,
  bodyClass,
  buttonClass,
  ChoiceCard,
  eyebrowClass,
  Field,
  hintClass,
  inputClass,
  labelClass,
  Notice,
  Panel,
  SectionHeader,
  selectClass,
  Stepper,
  textareaClass,
  type StepState,
} from "@/components/kit";
import { AiBadge, Portrait } from "@/components/ui";
import type { AvatarProvider, ConsentStatus } from "@/db/schema";
import { MAX_BLOCKED, MAX_BLOCKED_LENGTH, SUGGESTED_BLOCKED, normalizeBlocked, sameCategory } from "@/lib/blocked";
import {
  BIO_MAX,
  GREETING_MAX,
  greetingError,
  handleError,
  LICENSE_RANGE,
  NAME_MAX,
  nameError,
  parseLicenseCents,
  VOICE_STYLE_MAX,
  VOICE_STYLE_MIN,
} from "@/lib/creator-profile";
import { formatBRL } from "@/lib/money";
import type { ProviderChoice } from "@/lib/providers";

/** Um provedor na tela do criador: o preço do minuto de plataforma e o que falta para gravar. */
export type ProviderSetting = ProviderChoice & {
  /** O criador liberou este provedor. */
  enabled: boolean;
  /** O que falta para ele gravar este avatar; null quando está pronto. */
  missing: string | null;
  /** Posição na ordem salva pelo criador (0 é o padrão); -1 quando não está liberado. */
  rank?: number;
};

/** Falta que não diz o que fazer: vira um selo, não uma linha de aviso. */
const UNAVAILABLE = "Indisponível no momento.";

/** Resultado de um formulário: erro (lido na hora) ou sucesso. */
function FormResult({ state }: { state: FormState }) {
  if (state?.error) return <Notice tone="danger">{state.error}</Notice>;
  if (state?.ok) return <Notice tone="success">{state.ok}</Notice>;
  return null;
}

/** Leva o foco ao campo com erro (o primeiro, se for um grupo de caixas). */
function focusField(form: HTMLFormElement | null, field: string | undefined) {
  if (!form || !field) return;
  const el = form.elements.namedItem(field);
  const target = el instanceof RadioNodeList ? el[0] : el;
  if (target instanceof HTMLElement) target.focus();
}

/* ---------- Como o avatar grava ---------- */

/**
 * "Como o seu avatar grava": um cartão por provedor, com o minuto de plataforma
 * que a loja paga e o que falta quando ele ainda não grava. Pelo menos um fica
 * marcado. O primeiro marcado é o padrão do pedido ("Tornar padrão" o troca); a
 * ordem vai em campos escondidos `providers`, porque a dos cartões é fixa.
 */
export function ProvidersPicker({ providers, legendHidden = false }: { providers: ProviderSetting[]; legendHidden?: boolean }) {
  const [on, setOn] = useState<AvatarProvider[]>(() => {
    // A ordem salva (o primeiro é o padrão), não a dos cartões: salvar sem mudar nada não troca o padrão.
    const enabled = providers
      .filter((p) => p.enabled)
      .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
      .map((p) => p.id);
    return enabled.length ? enabled : [providers[0].id];
  });
  const toggle = (id: AvatarProvider) =>
    setOn((cur) => (cur.includes(id) ? (cur.length > 1 ? cur.filter((x) => x !== id) : cur) : [...cur, id]));
  const makeDefault = (id: AvatarProvider) => setOn((cur) => [id, ...cur.filter((x) => x !== id)]);
  // A mesma falta em todos (ex.: falta o vídeo de consentimento): dita uma vez só, em cima.
  const reasons = new Set(providers.map((p) => p.missing));
  const common = reasons.size === 1 && providers[0].missing !== UNAVAILABLE ? providers[0].missing : null;
  return (
    <fieldset className="grid gap-3" aria-describedby="providers-hint">
      <legend className={legendHidden ? "sr-only" : `${labelClass} mb-2`}>Como o seu avatar grava</legend>
      {on.map((id) => (
        <input key={id} type="hidden" name="providers" value={id} />
      ))}
      {common && <Notice tone="warning">{common}</Notice>}
      {providers.map((p) => {
        const checked = on.includes(p.id);
        const isDefault = checked && on[0] === p.id;
        const last = checked && on.length === 1;
        const unavailable = p.missing === UNAVAILABLE;
        return (
          <ChoiceCard
            key={p.id}
            control={
              <input
                type="checkbox"
                value={p.id}
                checked={checked}
                // O último marcado não sai: o avatar precisa de pelo menos um jeito de gravar.
                aria-disabled={last || undefined}
                onChange={() => toggle(p.id)}
              />
            }
            title={p.label}
            badge={
              <>
                {isDefault && <Badge tone="brand">Padrão</Badge>}
                {unavailable && <Badge>Indisponível agora</Badge>}
              </>
            }
            aside={`${p.minutePrice}/min`}
            description={p.description}
            note={!common && !unavailable ? (p.missing ?? undefined) : undefined}
            footer={
              checked && !isDefault ? (
                <button type="button" onClick={() => makeDefault(p.id)} className={buttonClass("secondary", "sm")}>
                  Tornar padrão
                </button>
              ) : undefined
            }
          />
        );
      })}
      <p id="providers-hint" className={hintClass}>
        O preço ao lado é o minuto de plataforma que a loja paga, além da sua licença. A loja escolhe um dos marcados no
        pedido; o padrão já vem escolhido. Pelo menos um fica marcado.
      </p>
    </fieldset>
  );
}

/** Só "Como o seu avatar grava", num formulário próprio (página Meu avatar). */
export function ProvidersForm({
  creatorId,
  providers,
  readOnly = false,
}: {
  creatorId: string;
  providers: ProviderSetting[];
  /** Avatar de demonstração: só mostra. */
  readOnly?: boolean;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateCreatorAction, null);
  return (
    <form action={action} onSubmit={submitWith(action)} className="grid gap-4">
      <input type="hidden" name="id" value={creatorId} />
      <input type="hidden" name="section" value="providers" />
      <fieldset disabled={readOnly} className="grid gap-4">
        <ProvidersPicker providers={providers} legendHidden />
        <div>
          <button disabled={pending || readOnly} aria-busy={pending} className={buttonClass("primary")}>
            {pending ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </fieldset>
      <FormResult state={state} />
    </form>
  );
}

/* ---------- Não divulgo ---------- */

/**
 * "Não divulgo": chips para tocar e um campo para outra categoria. Cada
 * categoria marcada vai num campo `blocked` próprio, sem vírgulas.
 */
export function BlockedCategoriesPicker({ initial = [] }: { initial?: readonly string[] }) {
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
    <fieldset className="grid gap-3" aria-describedby="blocked-hint">
      <legend className={`${labelClass} mb-2`}>Não divulgo</legend>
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
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium ring-1 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:opacity-40 ${
                on ? "bg-ink text-white ring-ink" : "bg-white text-ink ring-black/10 hover:ring-black/25"
              }`}
            >
              <span aria-hidden className="text-xs">
                {on ? "✕" : "+"}
              </span>
              {c}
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
          className={inputClass}
        />
        <button type="button" onClick={add} disabled={full || !draft.trim()} className={buttonClass("secondary", "md", "shrink-0")}>
          Adicionar
        </button>
      </div>
      <p id="blocked-hint" className={hintClass}>
        {full
          ? `Você marcou ${MAX_BLOCKED}, o máximo.`
          : "Toque para marcar. Apostas, armas, tabaco e as outras proibidas já ficam de fora para todos."}
      </p>
    </fieldset>
  );
}

/* ---------- Nichos ---------- */

function NichePicker({
  niches,
  selected,
  onChange,
  error,
}: {
  niches: readonly string[];
  /** Controlado (perfil, com a prévia) ou solto (cadastro). */
  selected?: readonly string[];
  onChange?: (next: string[]) => void;
  error?: ReactNode;
}) {
  return (
    <fieldset className="grid gap-2" aria-describedby="niches-hint">
      <legend className={`${labelClass} mb-2`}>Nichos</legend>
      <div className="flex flex-wrap gap-2">
        {niches.map((n) => (
          <label
            key={n}
            className="inline-flex h-9 cursor-pointer items-center rounded-full bg-white px-3.5 text-sm font-medium capitalize text-ink ring-1 ring-black/10 transition hover:ring-black/25 has-[:checked]:bg-ink has-[:checked]:text-white has-[:checked]:ring-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-2"
          >
            <input
              type="checkbox"
              name="niches"
              value={n}
              className="sr-only"
              aria-invalid={error ? true : undefined}
              {...(selected
                ? {
                    checked: selected.includes(n),
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                      onChange?.(e.target.checked ? [...selected, n] : selected.filter((x) => x !== n)),
                  }
                : {})}
            />
            {n}
          </label>
        ))}
      </div>
      {error ? (
        <p id="niches-hint" className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : (
        <p id="niches-hint" className={hintClass}>
          Escolha um ou mais: a vitrine filtra por eles.
        </p>
      )}
    </fieldset>
  );
}

/* ---------- Consentimento, rosto e revogação ---------- */

/** Gravar o consentimento (se falta), refazer o rosto, ou revogar a licença de vez (diferente de pausar). */
export function ConsentControls({
  creatorId,
  consentStatus,
  licenseActive,
  hasBodyPhoto,
  inReview = false,
}: {
  creatorId: string;
  consentStatus: ConsentStatus;
  licenseActive: boolean;
  /** Já há a foto do corpo (a base do vídeo de corpo inteiro)? */
  hasBodyPhoto: boolean;
  /** O último vídeo de consentimento está em conferência (a mesma regra do painel). */
  inReview?: boolean;
}) {
  // Vídeo em conferência: gravar de novo abriria um link novo e esconderia a conferência.
  if (consentStatus === "pending" && inReview) {
    return (
      <Notice tone="info">
        Recebemos o seu vídeo de consentimento e estamos conferindo. O avatar aparece assim que ele for aceito.
      </Notice>
    );
  }
  if (consentStatus === "pending") {
    return (
      <div className="grid gap-3">
        <Notice tone="warning">Falta o vídeo de consentimento: até lá, o avatar não aparece para ninguém.</Notice>
        <div>
          <ActionButton action={restartConsentAction.bind(null, creatorId)} label="Gravar o vídeo agora" variant="primary" />
        </div>
      </div>
    );
  }
  if (consentStatus === "revoked") {
    return <Notice tone="danger">Licença revogada: o seu rosto foi apagado e o avatar não volta.</Notice>;
  }
  return (
    <div className="grid gap-5">
      {licenseActive ? (
        <div className="grid gap-3">
          <div className="grid gap-1">
            <p className="font-semibold text-ink">Refazer o rosto do avatar</p>
            <p className={bodyClass}>
              Grave o vídeo de novo, com boa luz de frente e fundo liso: a foto dos primeiros segundos vira um rosto novo,
              mais nítido. O avatar segue com o rosto de agora até o novo ficar pronto.
            </p>
          </div>
          {!hasBodyPhoto && (
            <Notice tone="warning">
              Falta a foto do corpo: grave de novo para liberar o vídeo de corpo inteiro, com o produto na mão. No fim da
              gravação, dê um passo para trás, com as mãos à mostra.
            </Notice>
          )}
          <div>
            <ActionButton action={newFaceAction.bind(null, creatorId)} label="Gravar de novo para refazer o rosto" />
          </div>
        </div>
      ) : (
        <p className={bodyClass}>A licença está pausada. Para refazer o rosto, ative a licença no Perfil.</p>
      )}
      <div className="grid gap-3 rounded-2xl bg-red-50/60 p-4 ring-1 ring-red-100">
        <p className="text-sm font-semibold text-red-900">Revogar a licença</p>
        <p className="text-sm leading-relaxed text-red-900/80">
          Revogar é diferente de pausar: apagamos o seu rosto, a foto e o vídeo de consentimento, e recusamos os pedidos
          esperando você. Os vídeos já entregues continuam com os vendedores. Não dá para desfazer.
        </p>
        <div>
          <ActionButton
            action={revokeConsentAction.bind(null, creatorId)}
            label="Revogar a licença e apagar meu rosto"
            variant="danger"
            confirm={{ title: "Revogar a licença de vez?", message: "O seu rosto é apagado e o avatar não volta. Não dá para desfazer.", confirmLabel: "Revogar e apagar", tone: "danger" }}
          />
        </div>
      </div>
    </div>
  );
}

/* ---------- Perfil e licença ---------- */

/** O que a página Perfil manda ao navegador: sem a chave da foto do corpo nem dados de consentimento. */
export interface ProfileSnapshot {
  id: string;
  name: string;
  handle: string;
  bio: string;
  niches: string[];
  voiceStyle: string;
  greeting: string | null;
  /** A voz do avatar (Anam): feminina ou masculina, em pt-BR. */
  gender: "F" | "M";
  imageUrl: string;
  backdrop: [string, string];
  blockedCategories: string[];
  autoApprove: boolean;
  licenseActive: boolean;
  licenseMinuteCents: number;
  consentStatus: ConsentStatus;
  demo: boolean;
}

/**
 * Perfil público (nome, bio, nichos, jeito de falar, saudação) e licença (preço,
 * não divulgo, pré-aprovar, ativa/pausada) num formulário só, com a prévia do
 * cartão da vitrine ao lado. O @ não muda.
 */
export function ProfileForm({
  creator,
  niches,
  minuteCents,
}: {
  creator: ProfileSnapshot;
  niches: readonly string[];
  /** Minuto de plataforma do provedor mais barato do avatar (a vitrine mostra o preço com ele). */
  minuteCents: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(updateCreatorAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(creator.name);
  const [bio, setBio] = useState(creator.bio);
  const [chosen, setChosen] = useState<string[]>(creator.niches);
  const [license, setLicense] = useState((creator.licenseMinuteCents / 100).toFixed(2).replace(".", ","));
  const readOnly = creator.demo;
  const licenseCents = parseLicenseCents(license);
  const shown = licenseCents ?? creator.licenseMinuteCents;
  const fieldError = (f: string) => (state?.field === f ? state.error : undefined);

  useEffect(() => focusField(formRef.current, state?.field), [state]);

  return (
    <form
      ref={formRef}
      action={action}
      onSubmit={submitWith(action)}
      noValidate
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-8"
    >
      <input type="hidden" name="id" value={creator.id} />
      <input type="hidden" name="section" value="profile" />
      <input type="hidden" name="section" value="license" />

      <div className="grid min-w-0 content-start gap-6">
        {readOnly && (
          <Notice tone="info">Este é um avatar de demonstração: o perfil e a licença dele só podem ser vistos.</Notice>
        )}
        <fieldset disabled={readOnly} className="grid min-w-0 gap-6">
          <Panel>
            <SectionHeader title="Perfil público" description="O que as lojas e o público veem na vitrine e na sua página." />
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="Nome de criador" htmlFor="profile-name" error={fieldError("name")}>
                <input
                  id="profile-name"
                  name="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={NAME_MAX}
                  aria-invalid={fieldError("name") ? true : undefined}
                  className={inputClass}
                />
              </Field>
              <Field label="@ nas redes" htmlFor="profile-handle" hint="O @ não muda depois do cadastro.">
                <input id="profile-handle" value={creator.handle} readOnly className={`${inputClass} bg-stone-50 text-muted`} />
              </Field>
              <Field
                label="Bio curta"
                htmlFor="profile-bio"
                optional
                className="sm:col-span-2"
                hint={`${bio.length}/${BIO_MAX} caracteres.`}
              >
                <input
                  id="profile-bio"
                  name="bio"
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  maxLength={BIO_MAX}
                  className={inputClass}
                />
              </Field>
              <div className="sm:col-span-2">
                <NichePicker niches={niches} selected={chosen} onChange={setChosen} error={fieldError("niches")} />
              </div>
              <Field
                label="Seu jeito de falar"
                htmlFor="profile-voice"
                className="sm:col-span-2"
                error={fieldError("voiceStyle")}
                hint="Vai para os roteiros e para a sala ao vivo."
              >
                <textarea
                  id="profile-voice"
                  name="voiceStyle"
                  defaultValue={creator.voiceStyle}
                  maxLength={VOICE_STYLE_MAX}
                  rows={3}
                  aria-invalid={fieldError("voiceStyle") ? true : undefined}
                  className={textareaClass}
                />
              </Field>
              <Field
                label="Voz do avatar"
                htmlFor="profile-gender"
                error={fieldError("gender")}
                hint="A voz que o avatar usa ao vivo e nos vídeos."
              >
                <select id="profile-gender" name="gender" defaultValue={creator.gender} className={selectClass}>
                  <option value="F">Feminina (pt-BR)</option>
                  <option value="M">Masculina (pt-BR)</option>
                </select>
              </Field>
              <Field
                label="Saudação ao vivo"
                htmlFor="profile-greeting"
                optional
                className="sm:col-span-2"
                error={fieldError("greeting")}
                hint="A primeira fala do avatar na sala ao vivo. Vazia, ele usa uma saudação padrão."
              >
                <input
                  id="profile-greeting"
                  name="greeting"
                  defaultValue={creator.greeting ?? ""}
                  maxLength={GREETING_MAX}
                  placeholder="Ex.: Oi, gente! Eu sou a Lu, avatar de IA. Me pergunta qualquer coisa!"
                  aria-invalid={fieldError("greeting") ? true : undefined}
                  className={inputClass}
                />
              </Field>
            </div>
          </Panel>

          <Panel>
            <SectionHeader title="Licença" description="Quanto custa usar o seu rosto e o que você aceita divulgar." />
            <div className="grid gap-6">
              <Field
                label="Licença por minuto"
                htmlFor="profile-license"
                error={fieldError("license")}
                hint={licenseCents ? `Você recebe ${formatBRL(shown)} por minuto, inteiros, em vídeo gravado e em live.` : LICENSE_RANGE}
              >
                <input
                  id="profile-license"
                  name="license"
                  value={license}
                  onChange={(e) => setLicense(e.target.value)}
                  inputMode="decimal"
                  aria-invalid={fieldError("license") || (license !== "" && !licenseCents) ? true : undefined}
                  className={`${inputClass} max-w-48`}
                />
              </Field>
              <BlockedCategoriesPicker initial={creator.blockedCategories} />
              <div className="grid gap-3">
                <Toggle name="autoApprove" defaultChecked={creator.autoApprove} title="Pré-aprovar roteiros">
                  Os roteiros que passam na revisão saem logo após o pagamento, sem esperar você.
                </Toggle>
                {creator.consentStatus === "accepted" ? (
                  <Toggle name="licenseActive" defaultChecked={creator.licenseActive} title="Licença ativa">
                    Desmarque para pausar: o avatar sai da vitrine na hora e nenhum vídeo novo é gerado.
                  </Toggle>
                ) : (
                  <p className={hintClass}>
                    {creator.consentStatus === "pending"
                      ? "A licença fica ativa quando o seu vídeo de consentimento passar."
                      : "Licença revogada: o seu rosto foi apagado e o avatar não volta."}
                  </p>
                )}
              </div>
            </div>
          </Panel>

          <div>
            <button disabled={pending || readOnly} aria-busy={pending} className={buttonClass("brand", "lg")}>
              {pending ? "Salvando…" : "Salvar o perfil"}
            </button>
          </div>
        </fieldset>
        <FormResult state={state} />
      </div>

      <aside className="lg:sticky lg:top-24 lg:self-start" aria-label="Prévia na vitrine">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">Prévia na vitrine</p>
        <VitrineCard
          name={name.trim() || creator.name}
          handle={creator.handle}
          bio={bio.trim()}
          niches={chosen}
          imageUrl={creator.imageUrl}
          backdrop={creator.backdrop}
          price={`${formatBRL(Math.max(100, minuteCents + shown))}/min de vídeo`}
        />
        <p className={`mt-3 ${hintClass}`}>
          O preço é o minuto de plataforma mais a sua licença. Na vitrine, ele aparece na moeda de quem visita.
        </p>
      </aside>
    </form>
  );
}

/** Caixa com título e frase, para as opções da licença. */
function Toggle({
  name,
  defaultChecked,
  title,
  children,
}: {
  name: string;
  defaultChecked: boolean;
  title: string;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-black/10 transition hover:ring-black/20 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-2">
      <input type="checkbox" name={name} defaultChecked={defaultChecked} className="mt-0.5 size-4 shrink-0 accent-brand-2" />
      <span className="grid gap-0.5">
        <span className="text-sm font-semibold text-ink">{title}</span>
        <span className={hintClass}>{children}</span>
      </span>
    </label>
  );
}

/** O cartão do avatar como a vitrine da página inicial o mostra. */
export function VitrineCard({
  name,
  handle,
  bio,
  niches,
  imageUrl,
  backdrop,
  price,
}: {
  name: string;
  handle: string;
  bio: string;
  niches: readonly string[];
  imageUrl: string;
  backdrop: [string, string];
  price: string;
}) {
  return (
    <div className="mx-auto max-w-[260px] overflow-hidden rounded-3xl bg-white shadow-[0_24px_60px_-28px_rgba(46,52,120,0.5)] ring-1 ring-black/5 lg:mx-0 lg:max-w-none">
      <div className="relative">
        <Portrait src={imageUrl} alt={`Avatar de ${name}`} backdrop={backdrop} className="aspect-[3/4]" />
        <AiBadge className="absolute bottom-2 left-2" />
      </div>
      <div className="grid gap-1 p-4">
        <p className="font-semibold leading-tight text-ink">{name}</p>
        <p className="text-xs text-muted">{handle}</p>
        <p className="text-xs font-semibold text-brand-2">{price}</p>
        {bio && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-stone-600">{bio}</p>}
        {niches.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {niches.map((n) => (
              <span key={n} className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium capitalize text-stone-700">
                {n}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Cadastro ---------- */

const SIGNUP_STEPS = ["Perfil", "Licença", "Consentimento"] as const;
/** Em que etapa está cada campo: um erro do servidor leva a pessoa até ela. */
const FIELD_STEP: Record<string, number> = {
  name: 0,
  handle: 0,
  bio: 0,
  niches: 0,
  voiceStyle: 0,
  greeting: 0,
  license: 1,
  providers: 1,
  fullName: 2,
  consentImage: 2,
  email: 2,
  password: 2,
  confirm: 2,
};
/** Campos que mostram o próprio erro embaixo; os outros erros vão para o aviso geral. */
const FIELD_SHOWS_ERROR = new Set([
  "name",
  "handle",
  "niches",
  "voiceStyle",
  "greeting",
  "license",
  "fullName",
  "consentImage",
  "email",
  "password",
  "confirm",
]);

/** Quem ainda não entrou: criar a conta ou entrar numa que já existe, no envio. */
type AccountMode = "signup" | "signin";
/** O mínimo da senha (lib/auth.ts); o servidor confere o resto. */
const PASSWORD_MIN = 8;

type StepProblem = { error: string; field?: string };

/** Confere a etapa no navegador; o servidor confere tudo de novo no envio. */
function checkStep(step: number, data: FormData, account: AccountMode | null): StepProblem | null {
  const get = (k: string) => String(data.get(k) ?? "").trim();
  if (step === 0) {
    const nameProblem = nameError(get("name"));
    if (nameProblem) return { error: nameProblem, field: "name" };
    const handleProblem = handleError(get("handle"));
    if (handleProblem) return { error: handleProblem, field: "handle" };
    if (data.getAll("niches").length === 0) return { error: "Escolha pelo menos um nicho.", field: "niches" };
    if (get("voiceStyle").length < VOICE_STYLE_MIN) return { error: "Descreva o seu jeito de falar.", field: "voiceStyle" };
    const greetingProblem = greetingError(get("greeting"));
    if (greetingProblem) return { error: greetingProblem, field: "greeting" };
  }
  if (step === 1 && !parseLicenseCents(get("license"))) return { error: LICENSE_RANGE, field: "license" };
  if (step === 2) {
    const fullName = get("fullName").replace(/\s+/g, " ");
    if (fullName.split(" ").length < 2 || fullName.length > 120) {
      return { error: "Escreva o seu nome completo, como vai dizer no vídeo.", field: "fullName" };
    }
    if (!["consentImage", "consentApproval", "consentLabel"].every((k) => data.get(k) === "on")) {
      return { error: "Para licenciar o seu avatar, aceite os três termos.", field: "consentImage" };
    }
    if (account) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(get("email"))) return { error: "Confira o e-mail.", field: "email" };
      const password = String(data.get("password") ?? "");
      if (account === "signup" && password.length < PASSWORD_MIN) {
        return { error: `A senha precisa ter pelo menos ${PASSWORD_MIN} caracteres.`, field: "password" };
      }
      if (account === "signin" && !password) return { error: "Escreva a sua senha.", field: "password" };
      if (account === "signup" && password !== String(data.get("confirm") ?? "")) {
        return { error: "As duas senhas não são iguais.", field: "confirm" };
      }
    }
  }
  return null;
}

/**
 * Cadastro do criador em três etapas: 1 Perfil, 2 Licença, 3 Consentimento.
 * A página é aberta: quem ainda não entrou (signedIn falso) cria a conta, ou
 * entra nela, na etapa 3, e o envio faz as duas coisas.
 * Todas ficam no mesmo formulário (as escondidas também vão no envio); cada
 * "Continuar" confere a etapa no navegador, e o envio final é o
 * createCreatorAction de sempre, que leva ao vídeo de consentimento.
 */
export function CreatorSignup({
  niches,
  realistic,
  providers = [],
  signedIn,
}: {
  niches: readonly string[];
  /** Já entrou na conta? Se não, a etapa 3 pede e-mail e senha. */
  signedIn: boolean;
  /** Anam ligada: um quadro do vídeo do criador vira o avatar realista ao vivo. */
  realistic: boolean;
  /** Os provedores, com o preço já formatado no servidor. */
  providers?: ProviderSetting[];
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(createCreatorAction, null);
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<AccountMode>("signup");
  const account = signedIn ? null : mode;
  const [problem, setProblem] = useState<StepProblem | null>(null);
  const [seen, setSeen] = useState<FormState>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  // Erro novo do servidor: volta para a etapa do campo e mostra o erro lá.
  if (state !== seen) {
    setSeen(state);
    if (state?.error) {
      const at = state.field !== undefined ? FIELD_STEP[state.field] : undefined;
      if (at !== undefined) setStep(at);
      setProblem({ error: state.error, field: state.field });
    }
  }

  useEffect(() => focusField(formRef.current, problem?.field), [problem]);

  const go = (next: number) => {
    setProblem(null);
    setStep(next);
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const found = checkStep(step, data, account);
    if (found) {
      setProblem(found);
      return;
    }
    if (step < SIGNUP_STEPS.length - 1) {
      go(step + 1);
      return;
    }
    setProblem(null);
    startTransition(() => action(data));
  };

  const err = (f: string) => (problem?.field === f ? problem.error : undefined);
  const invalid = (f: string) => (problem?.field === f ? true : undefined);
  const steps = SIGNUP_STEPS.map((label, i) => ({
    label,
    state: (i < step ? "done" : i === step ? "current" : "todo") as StepState,
  }));
  const last = step === SIGNUP_STEPS.length - 1;

  return (
    <form ref={formRef} action={action} onSubmit={onSubmit} noValidate className="grid gap-8">
      <div ref={topRef} className="scroll-mt-24">
        <Stepper steps={steps} label="Etapas do cadastro" />
      </div>

      {/* 1. Perfil */}
      <div hidden={step !== 0}>
        <div className="grid gap-6">
          <StepTitle n={1} title="Seu perfil" text="Como você aparece na vitrine e como o seu avatar fala." />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Nome de criador" htmlFor="signup-name" error={err("name")}>
              <input
                id="signup-name"
                name="name"
                aria-required
                maxLength={NAME_MAX}
                aria-invalid={invalid("name")}
                className={inputClass}
                placeholder="Ex.: Lu Beleza"
              />
            </Field>
            <Field label="@ nas redes" htmlFor="signup-handle" error={err("handle")} hint="Não muda depois do cadastro.">
              <input
                id="signup-handle"
                name="handle"
                aria-required
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={invalid("handle")}
                className={inputClass}
                placeholder="@lubeleza"
              />
            </Field>
            <Field label="Bio curta" htmlFor="signup-bio" optional className="sm:col-span-2">
              <input id="signup-bio" name="bio" maxLength={BIO_MAX} className={inputClass} placeholder="O que você mostra e para quem" />
            </Field>
            <div className="sm:col-span-2">
              <NichePicker niches={niches} error={err("niches")} />
            </div>
            <Field
              label="Seu jeito de falar"
              htmlFor="signup-voice"
              className="sm:col-span-2"
              error={err("voiceStyle")}
              hint="Vai para os roteiros e para a sala ao vivo."
            >
              <textarea
                id="signup-voice"
                name="voiceStyle"
                aria-required
                rows={3}
                maxLength={VOICE_STYLE_MAX}
                aria-invalid={invalid("voiceStyle")}
                className={textareaClass}
                placeholder="Ex.: animada, fala rápido, chama todo mundo de amiga"
              />
            </Field>
            <Field
              label="Saudação ao vivo"
              htmlFor="signup-greeting"
              optional
              className="sm:col-span-2"
              error={err("greeting")}
              hint="A primeira fala do avatar na sala ao vivo. Vazia, ele usa uma saudação padrão."
            >
              <input
                id="signup-greeting"
                name="greeting"
                maxLength={GREETING_MAX}
                aria-invalid={invalid("greeting")}
                className={inputClass}
                placeholder="Ex.: Oi, gente! Eu sou a Lu, avatar de IA. Me pergunta qualquer coisa!"
              />
            </Field>
          </div>
        </div>
      </div>

      {/* 2. Licença */}
      <div hidden={step !== 1}>
        <div className="grid gap-6">
          <StepTitle n={2} title="Sua licença" text="Quanto custa um minuto com o seu rosto e o que você não divulga." />
          <Field
            label="Licença por minuto"
            htmlFor="signup-license"
            error={err("license")}
            hint="De R$ 1,00 a R$ 100,00. O valor é todo seu, em vídeo gravado e em live."
          >
            <input
              id="signup-license"
              name="license"
              aria-required
              inputMode="decimal"
              aria-invalid={invalid("license")}
              className={`${inputClass} max-w-48`}
              placeholder="R$ 5,00"
            />
          </Field>
          <BlockedCategoriesPicker />
          {providers.length > 0 && <ProvidersPicker providers={providers} />}
        </div>
      </div>

      {/* 3. Consentimento */}
      <div hidden={step !== 2}>
        <div className="grid gap-6">
          <StepTitle
            n={3}
            title="Consentimento"
            text="Depois daqui, você grava um vídeo curto, de 20 a 75 segundos: lê uma frase com o seu nome e um código, e depois fala um pouco, do seu jeito. Dá para gravar no celular pelo QR code."
          />
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Nome completo" htmlFor="signup-fullname" error={err("fullName")} hint="Você vai dizer este nome no vídeo.">
              <input
                id="signup-fullname"
                name="fullName"
                aria-required
                autoComplete="name"
                aria-invalid={invalid("fullName")}
                className={inputClass}
                placeholder="Ex.: Luana Souza Lima"
              />
            </Field>
            {realistic && (
              <Field label="Voz do avatar ao vivo" htmlFor="signup-gender">
                <select id="signup-gender" name="gender" className={selectClass} defaultValue="" required>
                  <option value="" disabled>
                    Escolha a voz
                  </option>
                  <option value="F">Feminina (pt-BR)</option>
                  <option value="M">Masculina (pt-BR)</option>
                </select>
              </Field>
            )}
          </div>
          <fieldset className="grid gap-3 rounded-3xl bg-white p-4 ring-1 ring-black/10 sm:p-5">
            <legend className="sr-only">Termos de licença do avatar</legend>
            <p className="text-sm font-semibold text-ink">
              Termos de licença do avatar <span className="font-normal text-muted">(v2026-11-28)</span>
            </p>
            <Term name="consentImage" invalid={invalid("consentImage")}>
              Sou a pessoa que vai aparecer no vídeo de consentimento e autorizo o uso do meu rosto e da minha voz,
              reproduzida por IA, como avatar de IA, só em lives e vídeos de produto contratados pelo Avatara.
            </Term>
            <Term name="consentApproval" invalid={invalid("consentImage")}>
              Sei que posso recusar qualquer roteiro, pausar a licença e também revogá-la, e aí o meu rosto é apagado.
            </Term>
            <Term name="consentLabel" invalid={invalid("consentImage")}>
              Concordo que todo vídeo leva o selo de IA e #publi, para quem assiste saber que é publicidade.
            </Term>
            {err("consentImage") && <p className="text-xs font-medium text-red-700">{err("consentImage")}</p>}
          </fieldset>
          {account && (
            <fieldset className="grid gap-4 rounded-3xl bg-white p-4 ring-1 ring-black/10 sm:p-5">
              <legend className="sr-only">Sua conta</legend>
              <input type="hidden" name="accountMode" value={account} />
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-ink">
                  {account === "signup" ? "Crie a sua conta" : "Entre na sua conta"}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setProblem(null);
                    setMode(account === "signup" ? "signin" : "signup");
                  }}
                  className="text-sm font-semibold text-brand hover:underline"
                >
                  {account === "signup" ? "Já tenho conta" : "Criar uma conta"}
                </button>
              </div>
              <p className={hintClass}>Com e-mail e senha, você cuida do seu avatar de qualquer aparelho.</p>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="E-mail" htmlFor="signup-email" error={err("email")} className="sm:col-span-2">
                  <input
                    id="signup-email"
                    name="email"
                    type="email"
                    aria-required
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-invalid={invalid("email")}
                    className={inputClass}
                  />
                </Field>
                <Field
                  label="Senha"
                  htmlFor="signup-password"
                  error={err("password")}
                  hint={account === "signup" ? `Pelo menos ${PASSWORD_MIN} caracteres.` : undefined}
                >
                  <input
                    id="signup-password"
                    name="password"
                    type="password"
                    aria-required
                    autoComplete={account === "signup" ? "new-password" : "current-password"}
                    aria-invalid={invalid("password")}
                    className={inputClass}
                  />
                </Field>
                {account === "signup" && (
                  <Field label="Repita a senha" htmlFor="signup-confirm" error={err("confirm")}>
                    <input
                      id="signup-confirm"
                      name="confirm"
                      type="password"
                      aria-required
                      autoComplete="new-password"
                      aria-invalid={invalid("confirm")}
                      className={inputClass}
                    />
                  </Field>
                )}
              </div>
            </fieldset>
          )}
        </div>
      </div>

      {problem && !FIELD_SHOWS_ERROR.has(problem.field ?? "") && <Notice tone="danger">{problem.error}</Notice>}
      {/* O erro de um campo também é lido na hora, uma vez só. */}
      <p role="alert" className="sr-only">
        {problem && FIELD_SHOWS_ERROR.has(problem.field ?? "") ? problem.error : ""}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/5 pt-6">
        {step > 0 ? (
          <button type="button" onClick={() => go(step - 1)} className={buttonClass("ghost")}>
            ← Voltar
          </button>
        ) : (
          <span className={hintClass}>Leva uns 3 minutos, com o vídeo.</span>
        )}
        <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass("brand", "lg")}>
          {pending
            ? "Criando…"
            : !last
              ? "Continuar"
              : account === "signup"
                ? "Criar a conta e ir para o vídeo"
                : account === "signin"
                  ? "Entrar e ir para o vídeo"
                  : "Continuar para o vídeo"}
        </button>
      </div>
    </form>
  );
}

function StepTitle({ n, title, text }: { n: number; title: string; text: string }) {
  return (
    <div className="grid gap-1.5">
      <p className={eyebrowClass}>Etapa {n} de {SIGNUP_STEPS.length}</p>
      <h2 className="text-xl font-bold tracking-tight text-ink">{title}</h2>
      <p className={bodyClass}>{text}</p>
    </div>
  );
}

function Term({ name, invalid, children }: { name: string; invalid?: boolean; children: ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-stone-700">
      <input type="checkbox" name={name} aria-invalid={invalid} className="mt-1 size-4 shrink-0 accent-brand-2" />
      <span>{children}</span>
    </label>
  );
}
