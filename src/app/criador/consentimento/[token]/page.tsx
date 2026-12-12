import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import QRCode from "qrcode";
import { ConsentRecorder } from "@/components/ConsentRecorder";
import { ButtonLink, EmptyState, hintClass, PageHeader, PageShell, Panel } from "@/components/kit";
import { consentPath, getConsentLink } from "@/lib/consent";
import { CONSENT_MAX_SECONDS, CONSENT_MIN_SECONDS, consentStatement, freeTalk } from "@/lib/consent-check";
import { appUrl } from "@/lib/market";

/**
 * Página do vídeo de consentimento (link de uso único, 24 h). Abre no
 * computador com um QR code para gravar no celular.
 */

// O token está na URL: nada de mandá-lo para outro site nem para buscadores.
export const metadata: Metadata = {
  title: "Vídeo de consentimento · Avatara",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default function ConsentPage({ params }: PageProps<"/criador/consentimento/[token]">) {
  return (
    <PageShell>
      <Suspense fallback={<div className="h-[600px] animate-pulse rounded-[28px] bg-black/5" />}>
        <Consent params={params} />
      </Suspense>
    </PageShell>
  );
}

async function Consent({ params }: { params: PageProps<"/criador/consentimento/[token]">["params"] }) {
  await connection();
  const { token } = await params;
  const link = await getConsentLink(token);

  if (link.state !== "open") {
    const message = {
      not_found: "Este link de consentimento não existe.",
      expired: "Este link expirou (vale 24 horas).",
      used: "Este link já foi usado.",
    }[link.state];
    return (
      <Panel>
        <h1 className="sr-only">{message}</h1>
        <EmptyState
          title={message}
          description="Peça um link novo em Meu avatar, na área do criador."
          action={
            <ButtonLink href={link.creator ? `/criador/avatar?id=${link.creator.id}` : "/criador"} variant="primary">
              Ir para Meu avatar
            </ButtonLink>
          }
        />
      </Panel>
    );
  }

  const { consent, creator } = link;
  const url = `${appUrl()}${consentPath(token)}`;
  const qr = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  const expires = new Date(consent.expiresAt).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  });

  return (
    <>
      <PageHeader
        eyebrow={
          consent.purpose === "new_face"
            ? `Rosto novo do avatar de ${creator.name}`
            : `Licença do avatar de ${creator.name} · etapa 3 de 3`
        }
        title={consent.purpose === "new_face" ? "Grave de novo para refazer o rosto" : "Grave o vídeo do seu avatar"}
        description={
          <>
            Só você pode licenciar o seu rosto. Olhando para a câmera, leia a frase de autorização e depois o texto
            abaixo, do seu jeito, entre {CONSENT_MIN_SECONDS} e {CONSENT_MAX_SECONDS} segundos. Com esse vídeo nós
            fazemos o seu avatar ao vivo e o seu avatar dos vídeos, com a sua voz.
          </>
        }
      />
      <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_260px] lg:gap-8">
        <Panel className="min-w-0">
          <ConsentRecorder
            token={token}
            statement={consentStatement(consent.fullName, consent.code)}
            talk={freeTalk()}
            maxSeconds={CONSENT_MAX_SECONDS}
            minSeconds={CONSENT_MIN_SECONDS}
          />
        </Panel>
        <Panel as="aside" className="h-fit space-y-4 text-sm">
          <p className="font-bold tracking-tight text-ink">Prefere gravar no celular?</p>
          <div
            className="mx-auto w-44 rounded-xl bg-white p-2 ring-1 ring-black/10"
            // SVG gerado aqui no servidor pelo pacote qrcode, só com a URL deste link.
            dangerouslySetInnerHTML={{ __html: qr }}
          />
          <p className={hintClass}>Aponte a câmera do celular. O link vale uma vez, até {expires}.</p>
          <ul className={`list-disc space-y-1 pl-4 ${hintClass}`}>
            <li>Rosto inteiro, de frente, com boa luz.</li>
            <li>Só você no vídeo, num lugar silencioso.</li>
            <li>Grave ao vivo, não a tela de outro aparelho.</li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
