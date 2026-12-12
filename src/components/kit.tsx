/**
 * Kit de interface do site: a mesma linguagem da página inicial (títulos escuros e
 * apertados, sobretítulo violeta, cartões brancos, pílulas arredondadas)
 * para todas as outras páginas. Componentes sem estado: servem a componentes de
 * servidor e de cliente. Use estes em vez de classes soltas, para que tamanhos,
 * espaços e alinhamentos fiquem iguais em todo o site.
 */
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";

/* ---------- Tipografia ---------- */

/** Sobretítulo violeta, como "O mercado" na página inicial. */
export const eyebrowClass = "text-brand text-xs font-semibold uppercase tracking-[0.18em]";
/** Título da página. */
export const pageTitleClass = "text-3xl font-black tracking-tight text-ink sm:text-4xl";
/** Título de uma seção ou de um cartão. */
export const sectionTitleClass = "text-lg font-bold tracking-tight text-ink";
/** Texto de apoio. */
export const leadClass = "text-base text-muted";
export const bodyClass = "text-sm leading-relaxed text-stone-600";
export const hintClass = "text-xs leading-relaxed text-muted";
/** Link de texto no meio de uma frase. */
export const linkClass =
  "font-semibold text-brand-2 underline decoration-brand-2/30 underline-offset-4 transition hover:decoration-brand-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2";
/** Link de volta, pequeno, acima do título. */
export const backLinkClass =
  "inline-flex items-center gap-1.5 rounded-full text-sm font-medium text-muted transition hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2";
/** Rótulo pequeno em caixa alta dentro de um cartão ("Fala do avatar"). */
export const labelCapsClass = "text-xs font-semibold uppercase tracking-wider text-muted";

/* ---------- Layout ---------- */

/** Largura e margens de uma página interna (a home usa max-w-6xl). */
export function PageShell({
  children,
  width = "default",
  className = "",
}: {
  children: ReactNode;
  /** narrow: formulários e cadastro; default: painéis e listas. */
  width?: "narrow" | "default";
  className?: string;
}) {
  const max = width === "narrow" ? "max-w-2xl" : "max-w-6xl";
  return <main className={`mx-auto w-full ${max} space-y-8 px-4 py-10 sm:px-6 sm:py-14 ${className}`}>{children}</main>;
}

/** Topo da página: sobretítulo, título, frase e ações, alinhados pela base. */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  media,
  back,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Logo ou retrato à esquerda do título. */
  media?: ReactNode;
  /** Link de volta acima do título ("← Meus pedidos"). */
  back?: { href: string; label: string };
}) {
  return (
    <header className="space-y-4">
      {back && (
        <Link href={back.href} className={backLinkClass}>
          <span aria-hidden>←</span> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          {media && <div className="shrink-0">{media}</div>}
          <div className="min-w-0 space-y-2">
            {eyebrow && <p className={eyebrowClass}>{eyebrow}</p>}
            <h1 className={`text-balance break-words ${pageTitleClass}`}>{title}</h1>
            {description && <p className={`max-w-2xl text-pretty ${leadClass}`}>{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

/** Cartão branco: o bloco básico de todas as páginas internas. */
export function Panel({
  children,
  className = "",
  as: Tag = "section",
  padding = "md",
}: {
  children: ReactNode;
  className?: string;
  as?: "section" | "div" | "article" | "aside";
  /** none: listas que vão de borda a borda (as linhas trazem o próprio espaço). */
  padding?: "none" | "sm" | "md" | "lg";
}) {
  const pad = { none: "", sm: "p-4", md: "p-5 sm:p-6", lg: "p-6 sm:p-8" }[padding];
  return (
    <Tag
      className={`card-sheen rounded-[28px] shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 ${pad} ${className}`}
    >
      {children}
    </Tag>
  );
}

/** Título de seção dentro de um Panel, com frase e ação opcionais. */
export function SectionHeader({
  title,
  description,
  action,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  id?: string;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h2 id={id} className={sectionTitleClass}>
          {title}
        </h2>
        {description && <p className={bodyClass}>{description}</p>}
      </div>
      {action}
    </div>
  );
}

/** Número grande com rótulo (painéis). */
export function Stat({ label, value, hint }: { label: ReactNode; value: ReactNode; hint?: ReactNode }) {
  return (
    <Panel padding="sm" className="flex flex-col justify-between gap-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="text-3xl font-black tracking-tight text-ink tabular-nums">{value}</p>
      {hint && <p className={hintClass}>{hint}</p>}
    </Panel>
  );
}

/** Estado vazio: o que falta e o próximo passo. */
export function EmptyState({ title, description, action }: { title: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-3xl border border-dashed border-black/10 bg-white/60 px-6 py-10 text-center">
      <p className="font-semibold text-ink">{title}</p>
      {description && <p className={`max-w-md ${bodyClass}`}>{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/* ---------- Botões e selos ---------- */

export type ButtonVariant = "primary" | "brand" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand text-white hover:bg-brand-1",
  brand: "bg-brand text-white shadow-lg shadow-brand-2/15 hover:bg-brand-1",
  secondary: "bg-white text-ink ring-1 ring-ink/20 hover:bg-stone-50",
  ghost: "text-ink hover:bg-black/5",
  danger: "bg-white text-red-700 ring-1 ring-red-200 hover:bg-red-50",
};
const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-sm",
  md: "h-11 px-5 text-sm",
  lg: "h-12 px-7 text-base",
};

/** Classes de um botão (ou de um link com cara de botão). */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", className = ""): string {
  return `inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:pointer-events-none disabled:opacity-50 ${BUTTON_VARIANT[variant]} ${BUTTON_SIZE[size]} ${className}`;
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link {...props} className={buttonClass(variant, size, className)} />;
}

export type BadgeTone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";
const BADGE_TONE: Record<BadgeTone, string> = {
  neutral: "bg-stone-100 text-stone-700 ring-stone-200",
  brand: "bg-brand-2/10 text-brand-2 ring-brand-2/20",
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  warning: "bg-amber-50 text-amber-800 ring-amber-200",
  danger: "bg-red-50 text-red-800 ring-red-200",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
};

export function Badge({ children, tone = "neutral", className = "" }: { children: ReactNode; tone?: BadgeTone; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${BADGE_TONE[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

/** Aviso dentro de uma página (sucesso, atenção, erro). */
export function Notice({
  children,
  tone = "info",
  title,
}: {
  children: ReactNode;
  tone?: "info" | "success" | "warning" | "danger";
  /** Primeira linha em negrito. */
  title?: ReactNode;
}) {
  const cls = {
    info: "bg-sky-50 text-sky-900 ring-sky-200",
    success: "bg-emerald-50 text-emerald-900 ring-emerald-200",
    warning: "bg-amber-50 text-amber-900 ring-amber-200",
    danger: "bg-red-50 text-red-900 ring-red-200",
  }[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ring-1 ${cls}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children}
    </div>
  );
}

/* ---------- Formulários ---------- */

export const labelClass = "text-sm font-semibold text-ink";
export const inputClass =
  "h-11 w-full rounded-2xl bg-white px-4 text-sm text-ink ring-1 ring-black/10 outline-none transition placeholder:text-stone-400 focus:ring-2 focus:ring-brand-2 aria-[invalid=true]:ring-red-400";
export const textareaClass =
  "min-h-28 w-full rounded-2xl bg-white px-4 py-3 text-sm text-ink ring-1 ring-black/10 outline-none transition placeholder:text-stone-400 focus:ring-2 focus:ring-brand-2 aria-[invalid=true]:ring-red-400";
/** Campo de arquivo: o botão "Escolher arquivo" vira uma pílula, como os outros botões. */
export const fileInputClass =
  "block w-full rounded-2xl bg-white p-1.5 text-sm text-muted ring-1 ring-black/10 transition file:mr-3 file:h-9 file:cursor-pointer file:rounded-full file:border-0 file:bg-ink file:px-4 file:text-sm file:font-semibold file:text-white hover:file:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-2";
export const selectClass = `${inputClass} cursor-pointer appearance-none select-arrow pr-10`;

/** Um campo: rótulo, controle, dica e erro, sempre no mesmo espaçamento. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  optional,
  children,
  className = "",
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`grid gap-1.5 ${className}`}>
      <label htmlFor={htmlFor} className={labelClass}>
        {label}
        {optional && <span className="ml-1 font-normal text-muted">(opcional)</span>}
      </label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-red-700">{error}</p>
      ) : (
        hint && <p className={hintClass}>{hint}</p>
      )}
    </div>
  );
}

/**
 * Cartão de escolha (rádio ou caixa) com título, selo, preço à direita e frase.
 * Ponha o `<input>` como `control`: o cartão inteiro vira a área de toque, e o
 * contorno marca o escolhido. Três colunas fixas (controle, texto, preço): o preço
 * fica sempre no canto de cima, à direita, alinhado com o título.
 */
export function ChoiceCard({
  control,
  title,
  badge,
  aside,
  description,
  note,
  footer,
  disabled = false,
  className = "",
}: {
  control: ReactNode;
  title: ReactNode;
  badge?: ReactNode;
  /** À direita do título: preço ou prazo. */
  aside?: ReactNode;
  description?: ReactNode;
  /** Linha de atenção (o que falta). */
  note?: ReactNode;
  /** Fora do label: botões secundários (ex.: "Deixar como padrão"). */
  footer?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`rounded-3xl bg-white ring-1 ring-black/10 transition has-[:checked]:bg-brand-2/[0.04] has-[:checked]:ring-2 has-[:checked]:ring-brand-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-2 has-[:focus-visible]:ring-offset-2 ${disabled ? "opacity-60" : "hover:ring-black/20"} ${className}`}
    >
      <label
        className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 p-4 sm:p-5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
      >
        <span className="flex h-6 items-center [&>input]:size-4 [&>input]:accent-brand-2">{control}</span>
        <span className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 font-semibold leading-snug text-ink">
          {title}
          {badge}
        </span>
        <span className="flex min-h-6 items-center justify-end whitespace-nowrap text-right text-sm font-semibold text-ink tabular-nums">
          {aside}
        </span>
        {description && <span className={`col-span-2 col-start-2 ${bodyClass}`}>{description}</span>}
        {note && <span className="col-span-2 col-start-2 text-xs font-medium text-amber-800">{note}</span>}
      </label>
      {footer && <div className="-mt-2 px-4 pb-4 pl-11 sm:px-5 sm:pb-5 sm:pl-12">{footer}</div>}
    </div>
  );
}

/* ---------- Resumo de valores ---------- */

/** Uma linha de rótulo e valor, com o valor alinhado à direita (preços, prazos). */
export function SummaryRow({
  label,
  value,
  strong = false,
}: {
  label: ReactNode;
  value: ReactNode;
  /** O total: maior e em negrito. */
  strong?: boolean;
}) {
  return (
    <div className={`flex items-baseline justify-between gap-4 ${strong ? "text-base font-bold text-ink" : "text-sm text-stone-600"}`}>
      <dt className="min-w-0">{label}</dt>
      <dd className={`shrink-0 text-right tabular-nums ${strong ? "" : "font-medium text-ink"}`}>{value}</dd>
    </div>
  );
}

/** Lista de SummaryRow, com divisória antes do total. */
export function SummaryList({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <dl className={`grid gap-2 ${className}`}>{children}</dl>;
}

/* ---------- Progresso ---------- */

export type StepState = "done" | "current" | "todo";

const STEP_STATE_LABEL: Record<StepState, string> = { done: "concluída", current: "etapa atual", todo: "a fazer" };

/**
 * Etapas em linha: bolinha numerada ou ✓, ligadas por um traço que ocupa a
 * largura toda. Até md (celular e tablet em pé), os nomes saem da linha e a etapa atual aparece
 * embaixo ("Etapa 2 de 4 · Pagamento"); a partir de md, todos os nomes ficam
 * na linha. O texto nunca quebra.
 */
export function Stepper({ steps, label = "Etapas" }: { steps: { label: string; state: StepState }[]; label?: string }) {
  const currentIndex = steps.findIndex((s) => s.state === "current");
  const current = currentIndex >= 0 ? steps[currentIndex] : null;
  return (
    <div className="w-full">
      <ol aria-label={label} className="flex w-full items-center">
        {steps.map((s, i) => {
          const last = i === steps.length - 1;
          return (
            <li
              key={s.label}
              aria-current={s.state === "current" ? "step" : undefined}
              className={`flex min-w-0 items-center ${last ? "shrink-0" : "flex-1"}`}
            >
              <span className="flex shrink-0 items-center gap-2">
                <span
                  aria-hidden
                  className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums transition ${
                    s.state === "done"
                      ? "bg-ink text-white"
                      : s.state === "current"
                        ? "bg-brand text-white shadow-[0_6px_18px_-6px_rgba(76,92,232,0.8)] ring-4 ring-brand-2/15"
                        : "bg-white text-muted ring-1 ring-black/10"
                  }`}
                >
                  {s.state === "done" ? (
                    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3.5 8.5l3 3 6-7" />
                    </svg>
                  ) : (
                    i + 1
                  )}
                </span>
                <span
                  aria-hidden
                  className={`hidden whitespace-nowrap text-sm md:inline ${
                    s.state === "current" ? "font-semibold text-ink" : s.state === "done" ? "font-medium text-ink" : "text-muted"
                  }`}
                >
                  {s.label}
                </span>
                <span className="sr-only">
                  {s.label} ({STEP_STATE_LABEL[s.state]})
                </span>
              </span>
              {!last && (
                <span
                  aria-hidden
                  className={`mx-2 h-0.5 min-w-4 flex-1 rounded-full md:mx-3 ${s.state === "done" ? "bg-ink" : "bg-black/10"}`}
                />
              )}
            </li>
          );
        })}
      </ol>
      {current && (
        <p aria-hidden className="mt-3 whitespace-nowrap text-sm md:hidden">
          <span className="text-muted tabular-nums">
            Etapa {currentIndex + 1} de {steps.length} ·{" "}
          </span>
          <span className="font-semibold text-ink">{current.label}</span>
        </p>
      )}
    </div>
  );
}

/** Abas de navegação dentro de uma área (links), com a atual marcada. */
export function SubNav({ items, current }: { items: { href: string; label: string }[]; current: string }) {
  return (
    <nav aria-label="Seções" className="-mx-1 flex gap-1 overflow-x-auto px-1">
      {items.map((it) => {
        const on = it.href === current;
        return (
          <Link
            key={it.href}
            href={it.href}
            aria-current={on ? "page" : undefined}
            className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 ${
              on ? "bg-ink text-white" : "text-stone-600 hover:bg-black/5 hover:text-ink"
            }`}
          >
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
