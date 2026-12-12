import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { ButtonLink, eyebrowClass, hintClass, linkClass } from "@/components/kit";
import { currentAccount, type AccountRole } from "@/lib/account";

/** O mesmo texto de src/app/opengraph-image.alt.txt. */
const OG_ALT =
  "Avatara: avatares de criadores para live commerce. Um avatar de IA ao vivo num celular apresenta um sérum com o preço na tela.";

export const metadata: Metadata = {
  title: "Criar conta",
  description:
    "Cadastre-se no Avatara como criador, para licenciar o seu avatar de IA com o seu preço, ou como empresa, para pedir vídeos e lives com avatares de criadores.",
  alternates: { canonical: "/cadastro" },
  // O openGraph da página troca o do layout inteiro: repete tipo, idioma, nome e a imagem de prévia.
  openGraph: {
    type: "website",
    locale: "pt_BR",
    siteName: "Avatara",
    images: [{ url: "/opengraph-image.png", width: 1200, height: 630, alt: OG_ALT }],
    title: "Criar conta no Avatara",
    description: "Criador licencia o avatar e aprova cada roteiro. Empresa pede vídeos e lives e acompanha os pedidos.",
  },
};

/** O perfil pedido no endereço (?perfil=criador|empresa), para destacar um cartão. */
function parsePerfil(v: string | string[] | undefined): AccountRole | null {
  const s = Array.isArray(v) ? v[0] : v;
  return s === "criador" ? "creator" : s === "empresa" ? "company" : null;
}

/**
 * "Criar conta": dois caminhos, criador ou empresa, lado a lado (um embaixo do
 * outro no celular). Quem já tem um perfil neste navegador vê o atalho para o
 * painel. O topo não depende de cookie e sai na hora; os cartões vêm em Suspense.
 */
export default function SignupPage({ searchParams }: PageProps<"/cadastro">) {
  return (
    <main className="relative isolate w-full overflow-x-clip">
      <div className="glass-blob animate-float absolute -right-24 top-6 -z-10 size-72 opacity-40" aria-hidden />
      <div className="glass-blob animate-float absolute -left-28 top-[28rem] -z-10 size-64 opacity-30 [animation-delay:-4s]" aria-hidden />
      <div className="mx-auto w-full max-w-6xl px-4 pb-24 pt-14 sm:px-6 sm:pt-20">
        <header className="mx-auto max-w-3xl text-center">
          <p className={eyebrowClass}>Criar conta</p>
          <h1 className="mt-3 text-balance text-4xl font-black tracking-tight text-ink sm:text-6xl">
            Como você quer usar o Avatara?
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-pretty text-lg text-muted">
            Escolha seu perfil. Você pode usar o mesmo e-mail e a mesma senha para os dois.
          </p>
        </header>
        <Suspense fallback={<CardsSkeleton />}>
          <Chooser searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

function CardsSkeleton() {
  return (
    <div className="mt-12 grid gap-5 md:grid-cols-2">
      <div className="h-[560px] animate-pulse rounded-[32px] bg-black/5" />
      <div className="h-[560px] animate-pulse rounded-[32px] bg-black/5" />
    </div>
  );
}

interface PathCard {
  role: AccountRole;
  eyebrow: string;
  title: string;
  text: string;
  bullets: string[];
  steps: string[];
  cta: { href: string; label: string };
  /** Quando este navegador já tem o perfil. */
  existing: { text: string; href: string; label: string; extra?: { href: string; label: string } };
  icon: ReactNode;
}

const CARDS: PathCard[] = [
  {
    role: "creator",
    eyebrow: "Para criadores",
    title: "Sou criador / influenciador",
    text: "Licencie o seu avatar de IA. Ele grava vídeos e faz lives para lojas, e você recebe por cada uso.",
    bullets: [
      "Você define o preço por minuto",
      "Aprova cada roteiro antes de o vídeo sair",
      "Diz o que não divulga e pausa quando quiser",
      "Recebe o valor inteiro no Pix",
    ],
    steps: ["Cadastre rosto e voz", "Defina preço e regras", "Aprove e receba"],
    cta: { href: "/criador/novo", label: "Licenciar meu avatar" },
    existing: {
      text: "Você já tem um perfil de criador.",
      href: "/criador",
      label: "Abrir o painel do criador",
      extra: { href: "/criador/novo", label: "Cadastrar outro avatar" },
    },
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5 20c1.2-3.5 3.8-5.5 7-5.5s5.8 2 7 5.5" />
        <path d="M18.5 3.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" />
      </svg>
    ),
  },
  {
    role: "company",
    eyebrow: "Para empresas",
    title: "Sou empresa / loja",
    text: "Peça vídeos e lives com avatares de criadores para o TikTok Shop, a Shopee e o Mercado Livre.",
    bullets: [
      "Roteiro escrito pela IA no jeito do criador",
      "Catálogo de produtos para pedir de novo em um clique",
      "Acompanhe cada pedido, do Pix ao vídeo pronto",
      "Tudo identificado como IA e #publi",
    ],
    steps: ["Cadastre a empresa", "Escolha um avatar", "Pague e acompanhe"],
    cta: { href: "/empresa/nova", label: "Cadastrar minha empresa" },
    existing: { text: "Você já tem uma empresa.", href: "/empresa", label: "Abrir o painel da empresa" },
    icon: (
      <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9l1.5-4.5h13L20 9" />
        <path d="M4 9h16v1.5a2.7 2.7 0 01-5.3 0 2.7 2.7 0 01-5.4 0A2.7 2.7 0 014 10.5z" />
        <path d="M5.5 13v6.5h13V13" />
        <path d="M10 19.5v-4h4v4" />
      </svg>
    ),
  },
];

async function Chooser({ searchParams }: { searchParams: PageProps<"/cadastro">["searchParams"] }) {
  await connection();
  const [sp, roles] = await Promise.all([
    searchParams,
    currentAccount().then(
      (a) => a.roles,
      (err) => {
        unstable_rethrow(err);
        console.error(JSON.stringify({ event: "account.read_failed", page: "cadastro", error: String(err) }));
        // Sem conseguir ler o perfil, a página segue como para um visitante.
        return [] as AccountRole[];
      },
    ),
  ]);
  const wanted = parsePerfil(sp.perfil);

  return (
    <div className="mt-12 space-y-6">
      {roles.length > 0 && (
        <div role="status" className="mx-auto flex max-w-3xl flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-3xl bg-white/80 px-5 py-4 text-center text-sm ring-1 ring-black/5 backdrop-blur">
          <span className="font-semibold text-ink">Você já tem {roles.length > 1 ? "os dois perfis" : roles[0] === "creator" ? "um perfil de criador" : "uma empresa"}.</span>
          {roles.map((r) => {
            const card = CARDS.find((c) => c.role === r)!;
            return (
              <Link key={r} href={card.existing.href} className={linkClass}>
                {card.existing.label}
              </Link>
            );
          })}
        </div>
      )}
      <div className="grid items-stretch gap-5 md:grid-cols-2">
        {CARDS.map((card) => (
          <ChoiceTile key={card.role} card={card} highlighted={wanted === card.role} has={roles.includes(card.role)} />
        ))}
      </div>
      <p className={`text-center ${hintClass}`}>
        Só quer ver um pedido? Ele já está em{" "}
        <Link href="/pedidos" className={linkClass}>
          Meus pedidos
        </Link>
        , sem cadastro.
      </p>
    </div>
  );
}

/** Um dos dois caminhos: o que é, o que ganha, como funciona e o botão. */
function ChoiceTile({ card, highlighted, has }: { card: PathCard; highlighted: boolean; has: boolean }) {
  return (
    <section
      aria-labelledby={`cadastro-${card.role}`}
      className={`card-sheen relative flex flex-col rounded-[32px] p-6 transition duration-300 sm:p-8 ${
        highlighted
          ? "shadow-[0_30px_80px_-30px_rgba(76,92,232,0.55)] ring-2 ring-brand-2"
          : "shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 hover:-translate-y-1"
      } ${highlighted ? "order-first md:order-none" : ""}`}
    >
      <div className="flex items-start justify-between gap-4">
        <span aria-hidden className="bg-brand grid size-12 shrink-0 place-items-center rounded-2xl text-white shadow-[0_8px_24px_-10px_rgba(76,92,232,0.7)]">
          {card.icon}
        </span>
        {highlighted && (
          <span className="whitespace-nowrap rounded-full bg-brand-2/10 px-3 py-1 text-xs font-semibold text-brand-2 ring-1 ring-brand-2/20">
            Indicado para você
          </span>
        )}
      </div>
      <p className={`mt-6 ${eyebrowClass}`}>{card.eyebrow}</p>
      <h2 id={`cadastro-${card.role}`} className="mt-2 text-balance text-3xl font-black tracking-tight text-ink sm:text-4xl">
        {card.title}
      </h2>
      <p className="mt-3 text-pretty text-base leading-relaxed text-stone-600">{card.text}</p>

      <ul className="mt-6 grid gap-3 text-sm text-ink">
        {card.bullets.map((b) => (
          <li key={b} className="flex items-start gap-3">
            <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ink text-white">
              <svg viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 8.5l3 3 6-7" />
              </svg>
            </span>
            <span>{b}</span>
          </li>
        ))}
      </ul>

      <div className="mt-8 border-t border-black/5 pt-6">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">Como funciona</p>
        <ol className="mt-3 grid grid-cols-3 gap-3">
          {card.steps.map((s, i) => (
            <li key={s} className="grid gap-2">
              <span aria-hidden className="text-brand text-2xl font-black tabular-nums">
                {i + 1}
              </span>
              <span className="text-xs font-medium leading-snug text-ink sm:text-sm">{s}</span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-3 pt-8">
        {has ? (
          <>
            <ButtonLink href={card.existing.href} variant="brand" size="lg">
              {card.existing.label}
            </ButtonLink>
            {card.existing.extra && (
              <ButtonLink href={card.existing.extra.href} variant="secondary" size="lg">
                {card.existing.extra.label}
              </ButtonLink>
            )}
          </>
        ) : (
          <ButtonLink href={card.cta.href} variant={highlighted ? "brand" : "primary"} size="lg" className="w-full sm:w-auto">
            {card.cta.label} <span aria-hidden>→</span>
          </ButtonLink>
        )}
      </div>
      {has && <p className={`mt-3 ${hintClass}`}>{card.existing.text}</p>}
    </section>
  );
}
