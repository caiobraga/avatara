import type { Metadata } from "next";
import { connection } from "next/server";
import { currentAccountId } from "@/lib/auth";
import { Suspense } from "react";
import { CreatorSignup } from "@/components/CreatorForms";
import { bodyClass, eyebrowClass, PageHeader, PageShell, Panel } from "@/components/kit";
import { SELLER_PROVIDERS } from "@/db/schema";
import { anamConfigured } from "@/lib/anam";
import { NICHES } from "@/lib/personas";
import { providerChoice, providerMinuteCents, providerMissing } from "@/lib/providers";
import { moneyFormatter } from "@/lib/region";
import { formatBRL } from "@/lib/money";
import { LICENSE_MINUTE_MAX_CENTS, LICENSE_MINUTE_MIN_CENTS } from "@/lib/pricing";

export const metadata: Metadata = {
  title: "Licencie o seu avatar",
  // Os limites da licença vêm de lib/pricing.ts: a frase nunca fica com outro valor.
  description: `Licencie o seu avatar de IA (rosto e voz) no Avatara: você define o preço da licença por minuto de vídeo, de ${formatBRL(LICENSE_MINUTE_MIN_CENTS)} a ${formatBRL(LICENSE_MINUTE_MAX_CENTS)}, aprova cada roteiro e recebe a licença inteira por Pix.`,
  alternates: { canonical: "/criador/novo" },
};

/** O que o criador ganha, ao lado do cadastro. */
const PERKS: { title: string; text: string }[] = [
  { title: "Seu preço por minuto", text: "Você define quanto cobra por minuto de vídeo e recebe o valor inteiro no Pix, em vídeo e em live." },
  { title: "Você aprova tudo", text: "Nenhum roteiro vira vídeo sem a sua aprovação. Recuse o que não combina com você." },
  { title: "Suas regras", text: "Diga o que não divulga, pause quando quiser e revogue: aí apagamos o seu rosto." },
  { title: "Selo de IA sempre", text: "Todo vídeo leva o selo “Avatar de IA” e #publi, para o público saber." },
];

export default function NewCreatorPage() {
  return (
    <PageShell>
      <PageHeader
        eyebrow="Para criadores"
        title="Licencie o seu avatar"
        description="Ganhe por minuto de vídeo e de live sem gravar nada: o seu avatar de IA fala do seu jeito, e você aprova cada roteiro."
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-8">
        <Panel padding="lg" className="min-w-0">
          <Suspense fallback={<div className="h-96 animate-pulse rounded-3xl bg-black/5" />}>
            <Form />
          </Suspense>
        </Panel>
        <aside aria-label="O que você ganha" className="order-first lg:order-none">
          <Panel className="lg:sticky lg:top-24">
            <p className={eyebrowClass}>O que você ganha</p>
            <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              {PERKS.map((p, i) => (
                <li key={p.title} className="flex gap-3">
                  <span
                    aria-hidden
                    className="bg-brand grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
                  >
                    {i + 1}
                  </span>
                  <span className="grid gap-0.5">
                    <span className="font-semibold text-ink">{p.title}</span>
                    <span className={bodyClass}>{p.text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </aside>
      </div>
    </PageShell>
  );
}

/** Um avatar pronto para gravar, só para saber o que o servidor não tem configurado agora. */
const READY = {
  consentStatus: "accepted",
  licenseActive: true,
  anamAvatarId: "-",
  anamVoiceId: "-",
  bodyPhotoKey: "-",
  liveAvatar: null,
} as const;

async function Form() {
  await connection();
  // O avatar nasce numa conta (e-mail e senha), mas a página fica aberta: quem não entrou
  // vê o formulário inteiro e cria a conta (ou entra) na última etapa, no envio.
  const signedIn = Boolean(await currentAccountId());
  const money = await moneyFormatter();
  // No cadastro nada grava ainda: o cartão só diz "indisponível" quando o serviço não está configurado.
  const providers = SELLER_PROVIDERS.map((p) => ({
    ...providerChoice(p, money.brl(providerMinuteCents(p))),
    enabled: p === "anam",
    missing: providerMissing(READY, p) && "Indisponível no momento.",
  }));
  return <CreatorSignup niches={NICHES} realistic={anamConfigured()} providers={providers} signedIn={signedIn} />;
}
