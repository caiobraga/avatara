"use client";

import { useEffect, useId, useState, type FocusEvent, type ReactNode } from "react";
import {
  buttonClass,
  hintClass,
  inputClass,
  labelClass,
  Notice,
  selectClass,
  textareaClass,
  type ButtonSize,
  type ButtonVariant,
} from "@/components/kit";

/**
 * Campos dos formulários da área da empresa, com as classes do kit
 * (components/kit.tsx). Diferente do `Field` do kit, a dica e o erro têm id e
 * ficam ligados ao controle (aria-describedby), para o leitor de tela lê-los.
 */

function Wrap({
  id,
  label,
  hint,
  error,
  optional,
  className = "",
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`grid content-start gap-1.5 ${className}`}>
      <label htmlFor={id} className={labelClass}>
        {label}
        {optional && <span className="ml-1 font-normal text-muted">(opcional)</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-red-700">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className={hintClass}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

const describedBy = (id: string, error?: string, hint?: ReactNode) =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

type InputProps = {
  label: string;
  name: string;
  defaultValue?: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  className?: string;
  type?: string;
  inputMode?: "text" | "email" | "tel" | "decimal" | "url" | "numeric";
  autoComplete?: string;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  /** Ao sair do campo (ex.: formatar o CNPJ). */
  onBlur?: (e: FocusEvent<HTMLInputElement>) => void;
};

export function TextField({ label, name, error, hint, optional, className, ...rest }: InputProps) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} optional={optional} className={className}>
      <input
        id={id}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className={inputClass}
        {...rest}
      />
    </Wrap>
  );
}

export function TextArea({
  label,
  name,
  error,
  hint,
  optional,
  className,
  rows = 4,
  ...rest
}: Omit<InputProps, "type" | "inputMode" | "onBlur"> & { rows?: number }) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} optional={optional} className={className}>
      <textarea
        id={id}
        name={name}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className={textareaClass}
        {...rest}
      />
    </Wrap>
  );
}

export function SelectField({
  label,
  name,
  options,
  defaultValue,
  error,
  hint,
  optional,
  className,
  empty,
}: {
  label: string;
  name: string;
  options: Record<string, string>;
  defaultValue?: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  className?: string;
  /** Texto da opção vazia; sem ele, não há opção vazia. */
  empty?: string;
}) {
  const id = useId();
  return (
    <Wrap id={id} label={label} hint={hint} error={error} optional={optional} className={className}>
      <select
        id={id}
        name={name}
        defaultValue={defaultValue ?? ""}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className={selectClass}
      >
        {empty !== undefined && <option value="">{empty}</option>}
        {Object.entries(options).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Wrap>
  );
}

/**
 * Foto com prévia: mostra a atual, troca pela escolhida e deixa tirar. O tipo e
 * o tamanho são conferidos aqui só para avisar antes; o servidor confere de novo
 * pelo conteúdo do arquivo.
 */
export function ImageField({
  label,
  name,
  removeName,
  currentUrl,
  hasCurrent = Boolean(currentUrl),
  maxBytes,
  error,
  hint,
  alt,
  square = false,
  placeholder,
}: {
  label: string;
  name: string;
  /** Campo que pede para tirar a foto atual ("1"); sem ele, não há como tirar (cadastro novo). */
  removeName?: string;
  currentUrl?: string | null;
  /** Há uma foto guardada, mesmo sem URL para mostrar. */
  hasCurrent?: boolean;
  maxBytes: number;
  error?: string;
  hint?: ReactNode;
  alt: string;
  square?: boolean;
  /** O que aparece no quadro sem foto (ex.: a inicial da empresa). */
  placeholder?: ReactNode;
}) {
  const id = useId();
  const [preview, setPreview] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [remove, setRemove] = useState(false);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);
  const shown = preview ?? (remove ? null : currentUrl ?? null);
  const message = localError ?? error;
  const mb = Math.round(maxBytes / 1024 / 1024);
  return (
    <div className="grid gap-2">
      <span className={labelClass} id={`${id}-label`}>
        {label} <span className="font-normal text-muted">(opcional)</span>
      </span>
      <div className="flex flex-wrap items-center gap-4">
        <div
          className={`grid shrink-0 place-items-center overflow-hidden bg-white ring-1 ring-black/10 ${
            square ? "size-24 rounded-3xl" : "h-32 w-24 rounded-3xl"
          }`}
        >
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- prévia local ou foto no R2
            <img src={shown} alt={alt} className={`size-full ${square ? "object-contain" : "object-cover"}`} />
          ) : (
            placeholder ?? (
              <span className="px-2 text-center text-xs text-muted">
                {hasCurrent && !remove ? "Foto guardada" : "Sem foto"}
              </span>
            )
          )}
        </div>
        <div className="grid gap-2">
          <label
            htmlFor={id}
            className={buttonClass(
              "secondary",
              "sm",
              "w-fit cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-2",
            )}
          >
            {hasCurrent || preview ? "Trocar a foto" : "Escolher a foto"}
            <input
              id={id}
              name={name}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-labelledby={`${id}-label`}
              aria-invalid={message ? true : undefined}
              aria-describedby={message ? `${id}-error` : `${id}-hint`}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                setLocalError(null);
                if (!file) return setPreview(null);
                if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
                  e.currentTarget.value = "";
                  setPreview(null);
                  return setLocalError("Escolha uma foto em JPEG, PNG ou WebP.");
                }
                if (file.size > maxBytes) {
                  e.currentTarget.value = "";
                  setPreview(null);
                  return setLocalError(`A foto passa de ${mb} MB. Escolha uma menor.`);
                }
                setRemove(false);
                setPreview(URL.createObjectURL(file));
              }}
            />
          </label>
          {removeName && hasCurrent && !preview && (
            <label className="flex items-center gap-2 text-sm text-stone-600">
              <input
                type="checkbox"
                name={removeName}
                value="1"
                checked={remove}
                onChange={(e) => setRemove(e.target.checked)}
                className="size-4 accent-brand-2"
              />
              Tirar a foto atual
            </label>
          )}
        </div>
      </div>
      {message ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-red-700">
          {message}
        </p>
      ) : (
        <p id={`${id}-hint`} className={hintClass}>
          {hint ?? `JPEG, PNG ou WebP, até ${mb} MB.`}
        </p>
      )}
    </div>
  );
}

/** Mensagem do formulário no aviso do kit: o erro é lido na hora (alert); o ok, sem interromper (status). */
export function FormMessage({ error, ok }: { error?: string; ok?: string }) {
  if (error) return <Notice tone="danger">{error}</Notice>;
  if (ok) return <Notice tone="success">✓ {ok}</Notice>;
  return null;
}

/** Bolinha girando dentro dos botões enquanto a action roda. */
export function Spinner() {
  return <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />;
}

export function SubmitButton({
  pending,
  label,
  pendingLabel,
  variant = "primary",
  size = "md",
}: {
  pending: boolean;
  label: string;
  pendingLabel: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={buttonClass(variant, size)}>
      {pending && <Spinner />}
      {pending ? pendingLabel : label}
    </button>
  );
}
