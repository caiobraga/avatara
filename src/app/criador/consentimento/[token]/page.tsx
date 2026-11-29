import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import QRCode from "qrcode";
import { ConsentRecorder } from "@/components/ConsentRecorder";
import { Card } from "@/components/ui";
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
    <main className="mx-auto w-full max-w-4xl space-y-4 px-4 py-8">
      <Suspense fallback={<div className="h-[600px] animate-pulse rounded-3xl bg-stone-200/60" />}>
        <Consent params={params} />
      </Suspense>
    </main>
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
      <Card className="space-y-3 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">{message}</h1>
        <p className="text-stone-600">Peça um link novo no painel do criador.</p>
        <Link
          href={link.creator ? `/criador?id=${link.creator.id}` : "/criador"}
          className="inline-block rounded-full bg-ink px-5 py-2.5 text-white"
        >
          Ir para o painel
        </Link>
      </Card>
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
      <div>
        <p className="text-sm text-stone-500">Licença do avatar de {creator.name} · passo 2 de 2</p>
        <h1 className="text-3xl font-semibold tracking-tight">Grave o vídeo do seu avatar</h1>
        <p className="mt-1 max-w-2xl text-stone-600">
          Só você pode licenciar o seu rosto. Olhando para a câmera, leia a frase de autorização e depois o texto
          abaixo, do seu jeito, entre {CONSENT_MIN_SECONDS} e {CONSENT_MAX_SECONDS} segundos. Com esse vídeo nós fazemos
          o seu avatar ao vivo e o seu avatar dos vídeos, com o seu rosto. A voz é uma voz padrão em português, não a sua.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-[1fr_240px]">
        <Card>
          <ConsentRecorder
            token={token}
            statement={consentStatement(consent.fullName, consent.code)}
            talk={freeTalk()}
            maxSeconds={CONSENT_MAX_SECONDS}
            minSeconds={CONSENT_MIN_SECONDS}
          />
        </Card>
        <Card className="h-fit space-y-3 text-sm">
          <p className="font-semibold">Prefere gravar no celular?</p>
          <div
            className="mx-auto w-44 rounded-xl bg-white p-2 ring-1 ring-black/10"
            // SVG gerado aqui no servidor pelo pacote qrcode, só com a URL deste link.
            dangerouslySetInnerHTML={{ __html: qr }}
          />
          <p className="text-xs text-stone-500">Aponte a câmera do celular. O link vale uma vez, até {expires}.</p>
          <ul className="list-disc space-y-1 pl-4 text-xs text-stone-500">
            <li>Rosto inteiro, de frente, com boa luz.</li>
            <li>Só você no vídeo, num lugar silencioso.</li>
            <li>Grave ao vivo, não a tela de outro aparelho.</li>
          </ul>
        </Card>
      </div>
    </>
  );
}
