"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  createCompanyAction,
  createProductAction,
  updateCompanyAction,
  updateProductAction,
} from "@/app/empresa/actions";
import { submitWith } from "@/components/client";
import { buttonClass, ButtonLink, hintClass, Stepper } from "@/components/kit";
import {
  firstStepWithError,
  formatCnpj,
  formatPhone,
  formText,
  MARKETPLACE_CHOICES,
  normalizePhone,
  SIGNUP_STEPS,
  signupStepErrors,
  tidyCnpjField,
  tidyPhoneField,
} from "@/lib/company-format";
import type { CompanyFormState } from "@/lib/company-rules";
import { FormMessage, ImageField, SelectField, SubmitButton, TextArea, TextField } from "./fields";

/**
 * Formulários da área da empresa. Enviam com submitWith (o React não limpa os
 * campos quando a action devolve erro) e mostram o erro de cada campo ao lado dele.
 * Este arquivo é de cliente: importa só lib/company-format.ts (sem banco).
 */

/** Ao sair do campo, o CNPJ e o telefone válidos ganham a pontuação. */
const tidyCnpj = (e: { currentTarget: HTMLInputElement }) => {
  e.currentTarget.value = tidyCnpjField(e.currentTarget.value);
};
const tidyPhone = (e: { currentTarget: HTMLInputElement }) => {
  e.currentTarget.value = tidyPhoneField(e.currentTarget.value);
};

/** A inicial da empresa no quadro do logo, enquanto não há logo. */
function Initial({ name }: { name: string }) {
  return (
    <span aria-hidden className="grid size-full place-items-center bg-ink text-3xl font-black text-white">
      {name.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

// ---------- cadastro em etapas ----------

const STEP_TEXT: { title: string; description: string }[] = [
  { title: "Sobre a empresa", description: "O nome aparece nos pedidos. Só ele é obrigatório." },
  { title: "Como falar com você", description: "Opcional. Fica só nos dados da empresa e dá para mudar no Perfil." },
  { title: "Logo da empresa", description: "Opcional. Aparece no painel; dá para mandar depois no Perfil." },
];

type Summary = { name: string; document: string; marketplace: string; email: string; phone: string };

/** Tira os erros dos campos de uma etapa (os de outras etapas continuam). */
function withoutStep(errors: Record<string, string>, step: number): Record<string, string> {
  const names: readonly string[] = SIGNUP_STEPS[step].fields;
  return Object.fromEntries(Object.entries(errors).filter(([k]) => !names.includes(k)));
}

/**
 * O cadastro da empresa em três etapas (empresa, contato, logo). Um só <form>:
 * as etapas fora da tela ficam `hidden`, mas os campos continuam no envio.
 * Cada "Continuar" confere a etapa; o servidor confere tudo de novo, e um erro
 * dele leva de volta à etapa do campo.
 */
export function CompanySignupForm({ logoMaxBytes, accountEmail }: { logoMaxBytes: number; accountEmail: string }) {
  const [state, action, pending] = useActionState<CompanyFormState, FormData>(createCompanyAction, null);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<Summary>({ name: "", document: "", marketplace: "", email: "", phone: "" });
  // Resposta nova do servidor: mostra os erros dela e volta à primeira etapa com erro.
  const [seen, setSeen] = useState(state);
  const [focusTick, setFocusTick] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setErrors(state?.fields ?? {});
    const back = firstStepWithError(state?.fields);
    if (back !== null) {
      setStep(back);
      setFocusTick((n) => n + 1);
    }
  }

  const formRef = useRef<HTMLFormElement>(null);
  // Ao trocar de etapa, o foco vai para o primeiro campo errado, ou o primeiro campo dela.
  useEffect(() => {
    if (focusTick === 0) return;
    const box = formRef.current?.querySelector<HTMLElement>(`[data-step="${step}"]`);
    const target =
      box?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? box?.querySelector<HTMLElement>("input:not([type=hidden]), select");
    target?.focus();
  }, [focusTick, step]);

  const last = SIGNUP_STEPS.length - 1;
  const go = (to: number, data: FormData) => {
    const get = formText(data);
    setSummary({
      name: get("name").replace(/\s+/g, " "),
      document: get("document") ? formatCnpj(get("document")) : "",
      marketplace: MARKETPLACE_CHOICES[get("defaultMarketplace") as keyof typeof MARKETPLACE_CHOICES] ?? "",
      email: get("contactEmail"),
      phone: get("contactPhone") ? formatPhone(normalizePhone(get("contactPhone"))) || get("contactPhone") : "",
    });
    setStep(to);
    setFocusTick((n) => n + 1);
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const get = formText(data);
    // No "Continuar", confere a etapa da tela; no "Criar", todas.
    const check = step < last ? [step] : SIGNUP_STEPS.map((_, i) => i);
    for (const i of check) {
      const found = signupStepErrors(i, get);
      if (Object.keys(found).length) {
        setErrors((prev) => ({ ...withoutStep(prev, i), ...found }));
        if (i !== step) go(i, data);
        else setFocusTick((n) => n + 1);
        return;
      }
    }
    setErrors((prev) => withoutStep(prev, step));
    if (step < last) return go(step + 1, data);
    startTransition(() => action(data));
  };

  const back = () => {
    if (!formRef.current) return;
    go(step - 1, new FormData(formRef.current));
  };

  const f = errors;
  return (
    <form ref={formRef} action={action} onSubmit={onSubmit} noValidate className="grid gap-6">
      <Stepper
        label="Etapas do cadastro"
        steps={SIGNUP_STEPS.map((s, i) => ({ label: s.label, state: i < step ? "done" : i === step ? "current" : "todo" }))}
      />
      <p className="sr-only" aria-live="polite">
        Etapa {step + 1} de {SIGNUP_STEPS.length}: {STEP_TEXT[step].title}
      </p>

      <fieldset data-step={0} hidden={step !== 0} className="min-w-0 space-y-5">
        <StepLegend step={0} />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            label="Nome da empresa ou da loja"
            name="name"
            error={f.name}
            autoComplete="organization"
            maxLength={80}
            required
            placeholder="Ex.: Loja da Bia"
            className="sm:col-span-2"
          />
          <TextField
            label="CNPJ"
            name="document"
            optional
            error={f.document}
            hint="Números ou o CNPJ novo, com letras."
            placeholder="00.000.000/0000-00"
            maxLength={20}
            onBlur={tidyCnpj}
          />
          <SelectField
            label="Onde você mais vende"
            name="defaultMarketplace"
            optional
            options={MARKETPLACE_CHOICES}
            error={f.defaultMarketplace}
            empty="Escolho depois"
            hint="Vem marcado nos pedidos novos."
          />
        </div>
      </fieldset>

      <fieldset data-step={1} hidden={step !== 1} className="min-w-0 space-y-5">
        <StepLegend step={1} />
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            label="E-mail de contato"
            name="contactEmail"
            type="email"
            inputMode="email"
            autoComplete="email"
            optional
            defaultValue={accountEmail}
            hint="Você pode usar outro contato. O e-mail de acesso continua o mesmo."
            error={f.contactEmail}
            placeholder="voce@loja.com.br"
            maxLength={254}
          />
          <TextField
            label="Telefone ou WhatsApp"
            name="contactPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            optional
            error={f.contactPhone}
            placeholder="(11) 98888-7777"
            maxLength={20}
            onBlur={tidyPhone}
          />
        </div>
      </fieldset>

      <fieldset data-step={2} hidden={step !== 2} className="min-w-0 space-y-5">
        <StepLegend step={2} />
        <div className="grid gap-5">
          <ImageField
            label="Logo"
            name="logo"
            maxBytes={logoMaxBytes}
            error={f.logo}
            alt="Prévia do logo"
            square
            placeholder={<Initial name={summary.name} />}
          />
          <dl className="grid gap-x-6 gap-y-3 rounded-3xl bg-white/70 p-4 text-sm ring-1 ring-black/5 sm:grid-cols-2 sm:p-5">
            <SummaryItem label="Empresa" value={summary.name} />
            <SummaryItem label="CNPJ" value={summary.document} />
            <SummaryItem label="Onde mais vende" value={summary.marketplace} />
            <SummaryItem label="Contato" value={[summary.email, summary.phone].filter(Boolean).join(" · ")} />
          </dl>
        </div>
      </fieldset>

      {state?.error && <FormMessage error={state.error} />}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/5 pt-5">
        {step > 0 ? (
          <button type="button" onClick={back} disabled={pending} className={buttonClass("ghost")}>
            ← Voltar
          </button>
        ) : (
          <span className={hintClass}>Leva menos de um minuto.</span>
        )}
        {step < last ? (
          <button type="submit" className={buttonClass("primary")}>
            Continuar →
          </button>
        ) : (
          <SubmitButton pending={pending} label="Criar a empresa" pendingLabel="Criando…" variant="brand" />
        )}
      </div>
    </form>
  );
}

function StepLegend({ step }: { step: number }) {
  return (
    <legend className="grid gap-1">
      <span className="text-lg font-bold tracking-tight text-ink">{STEP_TEXT[step].title}</span>
      <span className="text-sm text-muted">{STEP_TEXT[step].description}</span>
    </legend>
  );
}

function SummaryItem({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="truncate font-medium text-ink">{value || <span className="font-normal text-muted">—</span>}</dd>
    </div>
  );
}

// ---------- perfil ----------

export interface CompanyValues {
  name: string;
  document: string;
  contactEmail: string;
  contactPhone: string;
  defaultMarketplace: string;
  logoUrl: string | null;
}

/** Os dados da empresa e o logo (página Perfil). */
export function CompanyForm({ initial, logoMaxBytes }: { initial: CompanyValues; logoMaxBytes: number }) {
  const [state, action, pending] = useActionState<CompanyFormState, FormData>(updateCompanyAction, null);
  const f = state?.fields ?? {};
  return (
    <form action={action} onSubmit={submitWith(action)} noValidate className="grid gap-5 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <ImageField
          label="Logo"
          name="logo"
          removeName="removeLogo"
          currentUrl={initial.logoUrl}
          maxBytes={logoMaxBytes}
          error={f.logo}
          alt="Logo da empresa"
          square
          placeholder={<Initial name={initial.name} />}
        />
      </div>
      <TextField
        label="Nome da empresa ou da loja"
        name="name"
        defaultValue={initial.name}
        error={f.name}
        autoComplete="organization"
        maxLength={80}
        required
        className="sm:col-span-2"
      />
      <TextField
        label="CNPJ"
        name="document"
        optional
        defaultValue={initial.document}
        error={f.document}
        hint="Números ou o CNPJ novo, com letras."
        placeholder="00.000.000/0000-00"
        maxLength={20}
        onBlur={tidyCnpj}
      />
      <SelectField
        label="Onde você mais vende"
        name="defaultMarketplace"
        optional
        options={MARKETPLACE_CHOICES}
        defaultValue={initial.defaultMarketplace}
        error={f.defaultMarketplace}
        empty="Escolho depois"
        hint="Vem marcado nos pedidos novos."
      />
      <TextField
        label="E-mail de contato"
        name="contactEmail"
        type="email"
        inputMode="email"
        autoComplete="email"
        optional
        defaultValue={initial.contactEmail}
        error={f.contactEmail}
        maxLength={254}
      />
      <TextField
        label="Telefone ou WhatsApp"
        name="contactPhone"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        optional
        defaultValue={initial.contactPhone}
        error={f.contactPhone}
        placeholder="(11) 98888-7777"
        maxLength={20}
        onBlur={tidyPhone}
      />
      <div className="grid gap-3 border-t border-black/5 pt-5 sm:col-span-2">
        <FormMessage error={state?.error} ok={state?.ok} />
        <div>
          <SubmitButton pending={pending} label="Salvar os dados" pendingLabel="Salvando…" />
        </div>
      </div>
    </form>
  );
}

// ---------- produto ----------

export interface ProductValues {
  id: string;
  name: string;
  details: string;
  price: string;
  url: string;
  marketplace: string;
  imageUrl: string | null;
  hasImage: boolean;
}

/** Criar um produto do catálogo (sem `initial`) ou editar um. */
export function ProductForm({
  initial,
  defaultMarketplace,
  photoMaxBytes,
}: {
  initial?: ProductValues;
  defaultMarketplace?: string;
  photoMaxBytes: number;
}) {
  const editing = Boolean(initial);
  const [state, action, pending] = useActionState<CompanyFormState, FormData>(
    editing ? updateProductAction : createProductAction,
    null,
  );
  const f = state?.fields ?? {};
  return (
    <form action={action} onSubmit={submitWith(action)} noValidate className="grid gap-5 sm:grid-cols-2">
      {initial && <input type="hidden" name="id" value={initial.id} />}
      <TextField
        label="Nome do produto"
        name="name"
        defaultValue={initial?.name}
        error={f.name}
        maxLength={120}
        required
        placeholder="Ex.: Sérum Vitamina C 30 ml"
        className="sm:col-span-2"
      />
      <SelectField
        label="Onde é vendido"
        name="marketplace"
        options={MARKETPLACE_CHOICES}
        defaultValue={initial?.marketplace ?? defaultMarketplace ?? "tiktok_shop"}
        error={f.marketplace}
      />
      <TextField
        label="Preço"
        name="price"
        optional
        inputMode="decimal"
        defaultValue={initial?.price}
        error={f.price}
        placeholder="49,90"
        hint="Em reais. O avatar fala o preço se ele estiver aqui."
        maxLength={20}
      />
      <TextField
        label="Link do produto"
        name="url"
        type="url"
        inputMode="url"
        optional
        defaultValue={initial?.url}
        error={f.url}
        placeholder="https://"
        maxLength={500}
        className="sm:col-span-2"
      />
      <TextArea
        label="Sobre o produto"
        name="details"
        defaultValue={initial?.details}
        error={f.details}
        rows={6}
        maxLength={3000}
        required
        hint="Benefícios, medidas, como usar. O roteiro do avatar só fala o que está aqui."
        className="sm:col-span-2"
      />
      <div className="sm:col-span-2">
        <ImageField
          label="Foto do produto"
          name="image"
          removeName={editing ? "removeImage" : undefined}
          currentUrl={initial?.imageUrl}
          hasCurrent={initial?.hasImage}
          maxBytes={photoMaxBytes}
          error={f.image}
          alt="Foto do produto"
          hint="Fundo limpo, o produto inteiro. É ela que o avatar segura no vídeo de corpo inteiro."
        />
      </div>
      <div className="grid gap-3 border-t border-black/5 pt-5 sm:col-span-2">
        <FormMessage error={state?.error} ok={state?.ok} />
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton
            pending={pending}
            label={editing ? "Salvar o produto" : "Criar o produto"}
            pendingLabel="Salvando…"
          />
          <ButtonLink href="/empresa/produtos" variant="ghost">
            {editing ? "Voltar aos produtos" : "Cancelar"}
          </ButtonLink>
        </div>
      </div>
    </form>
  );
}
