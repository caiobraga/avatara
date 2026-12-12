/**
 * "Use o seu avatar": o criador pede um vídeo ou uma live com o próprio avatar
 * e paga só o minuto de plataforma, sem licença e sem aprovação. Componente de
 * servidor: os preços saem daqui prontos para os formulários.
 */
import { EmptyState, hintClass, Panel, SectionHeader } from "@/components/kit";
import { OwnVideoForm } from "@/components/creator/OwnVideoForm";
import { LiveOrderForm } from "@/components/LiveForms";
import { OrderForm } from "@/components/OrderForm";
import type { Creator } from "@/db/schema";
import {
  FREE_SELF_MINUTES_PER_MONTH,
  formatMinutes,
  LIVE_MINUTE_OPTIONS,
  MIN_CHARGE_CENTS,
  platformMinuteCents,
  quote,
} from "@/lib/pricing";
import { ownVideoReady, ownVideoStockVoice } from "@/lib/own-video";
import { availableProviders, providerChoice, providerMinuteCents } from "@/lib/providers";
import type { MoneyFormatter } from "@/lib/region";

export function SelfUsePanel({ creator, money, freeLeft }: { creator: Creator; money: MoneyFormatter; freeLeft: number }) {
  // O uso próprio é em reais (Pix).
  const brl = money.brl;
  const canUseOwn = creator.consentStatus === "accepted" && creator.licenseActive;
  // Só o minuto de plataforma de cada provedor pronto (com o piso do Pix).
  const ownProviders = availableProviders(creator).map((p) =>
    providerChoice(
      p,
      brl(quote({ minutes: 1, licenseMinuteCents: 0, selfUse: true, minuteCents: providerMinuteCents(p) }).amountCents),
    ),
  );
  return (
    <Panel>
      <SectionHeader
        id="uso-proprio"
        title="Use o seu avatar"
        description={
          <>
            Para os seus próprios produtos, você paga só o minuto de plataforma:{" "}
            <strong className="text-ink">{brl(platformMinuteCents())} por minuto</strong>, em vídeo ou em live, sem a
            licença que as lojas pagam ({brl(creator.licenseMinuteCents)} por minuto). Sem aprovação: sai logo após o
            Pix.
          </>
        }
      />
      {!canUseOwn ? (
        <EmptyState
          title="Ainda não dá para usar"
          description={
            creator.consentStatus === "accepted"
              ? "A licença está pausada. Ative no Perfil para pedir vídeos e lives."
              : "O avatar fica pronto quando o vídeo de consentimento passar."
          }
        />
      ) : (
        <div className="grid gap-3">
          {!creator.demo && (
            <p
              className={`rounded-2xl p-3 text-sm ring-1 ${freeLeft > 0 ? "bg-emerald-50 text-emerald-900 ring-emerald-200" : "bg-black/[0.03] text-ink ring-black/5"}`}
            >
              {freeLeft > 0 ? (
                <>
                  <strong>
                    {freeLeft === FREE_SELF_MINUTES_PER_MONTH
                      ? `${formatMinutes(freeLeft)} grátis este mês`
                      : `Faltam ${formatMinutes(freeLeft)} grátis este mês`}
                  </strong>{" "}
                  em vídeos seus, em qualquer formato (com o roteiro da IA, a fala nova ou uma gravação com o seu avatar).
                  Depois, você paga só o minuto de plataforma.
                </>
              ) : (
                <>
                  Os {FREE_SELF_MINUTES_PER_MONTH} minutos grátis deste mês já foram usados. Agora você paga só o minuto de
                  plataforma; os grátis voltam no dia 1.
                </>
              )}
            </p>
          )}
          {ownProviders.length > 0 ? (
            <Disclosure title="Pedir um vídeo para mim" text="Roteiro da IA no seu jeito, pronto para as lojas.">
              <OrderForm creatorId={creator.id} creatorName={creator.name} selfUse providers={ownProviders} />
            </Disclosure>
          ) : (
            <p className={hintClass}>O vídeo fica disponível quando o rosto realista estiver pronto.</p>
          )}
          {ownVideoReady(creator) && !creator.demo && (
            <Disclosure
              title="Meu vídeo, com a fala nova"
              text={`Mande um vídeo seu e escreva outra fala: a IA troca a fala e mexe a boca. ${brl(providerMinuteCents("sync"))} por minuto.`}
            >
              <OwnVideoForm
                creatorId={creator.id}
                perMinuteCents={providerMinuteCents("sync")}
                stockVoice={ownVideoStockVoice(creator) !== null}
              />
            </Disclosure>
          )}
          <Disclosure title="Fazer uma live no TikTok com o meu avatar" text="Escolha os minutos; o avatar vende ao vivo.">
            <LiveOrderForm
              creatorId={creator.id}
              creatorName={creator.name}
              selfUse
              options={LIVE_MINUTE_OPTIONS.map((m) => ({
                minutes: m,
                label: formatMinutes(m),
                price: brl(quote({ minutes: m, licenseMinuteCents: 0, selfUse: true }).amountCents),
              }))}
            />
          </Disclosure>
          <p className={hintClass}>
            O Pix mínimo é de {brl(MIN_CHARGE_CENTS)}.
            {ownProviders.some((p) => p.fullBody) && " O corpo inteiro tem o minuto dele: o preço aparece no pedido."}
          </p>
        </div>
      )}
    </Panel>
  );
}

function Disclosure({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-3xl bg-white ring-1 ring-black/10 open:ring-brand-2/40">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-3xl p-4 focus-visible:outline-2 focus-visible:outline-brand-2 sm:p-5 [&::-webkit-details-marker]:hidden">
        <span className="grid gap-0.5">
          <span className="font-semibold text-ink">{title}</span>
          <span className={hintClass}>{text}</span>
        </span>
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-stone-100 text-ink transition group-open:rotate-45">
          +
        </span>
      </summary>
      <div className="border-t border-black/5 p-4 sm:p-5">{children}</div>
    </details>
  );
}
