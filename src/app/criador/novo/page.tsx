import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CreatorSignup } from "@/components/CreatorForms";
import { Card } from "@/components/ui";
import { anamConfigured } from "@/lib/anam";
import { formatBRL, platformFeeBps } from "@/lib/money";
import { NICHES } from "@/lib/personas";
import { AI_DISCLOSURE } from "@/lib/script-schema";
import { SELF_USE_PRICE_CENTS } from "@/lib/self-use";
import { DEFAULT_OG_IMAGE, pageAlternates, pageOpenGraph } from "@/lib/site";

const TITLE = "Licencie o seu avatar";
const DESCRIPTION =
  "Licencie o seu avatar de IA e ganhe por vídeo sem gravar nada: você define o preço, o que não divulga e aprova cada roteiro. 80% de cada vídeo vai para você no Pix.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: pageAlternates("/criador/novo"),
  openGraph: pageOpenGraph({ url: "/criador/novo", title: TITLE, description: DESCRIPTION, images: [DEFAULT_OG_IMAGE] }),
};

export default function NewCreatorPage() {
  const creatorPercent = 100 - platformFeeBps() / 100;
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 space-y-4">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Licencie o seu avatar</h1>
        <p className="mt-1 text-stone-600">
          Ganhe por vídeo sem gravar nada: você define o preço, o que não divulga e aprova cada roteiro.
        </p>
      </div>
      {/* Os fatos da licença em texto no HTML do servidor, antes do formulário (que espera a requisição). */}
      <Card className="text-sm">
        <h2 className="font-semibold">O que você recebe como criador</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-stone-600">
          <li>{creatorPercent}% do preço de cada vídeo é seu. Os ganhos aparecem no seu painel.</li>
          <li>
            Você define o preço por vídeo, os nichos e o que não divulga. Apostas, armas, tabaco e as outras categorias
            proibidas ficam de fora para todos.
          </li>
          <li>Você aprova ou recusa cada roteiro, ou pré-aprova os que passam na revisão.</li>
          <li>
            O avatar só existe depois do seu vídeo de consentimento: de 20 a 75 segundos, gravado no navegador (ou no
            celular, pelo QR code), com o seu nome, a autorização e um código.
          </li>
          <li>Todo vídeo do seu avatar sai identificado como IA e publicidade: “{AI_DISCLOSURE}”.</li>
          <li>
            Pausar tira o avatar da vitrine na hora. Revogar a licença apaga o seu rosto e a voz clonada e recusa os
            pedidos esperando você; os vídeos já entregues continuam com os vendedores.
          </li>
          <li>
            Você também pode pedir vídeos do seu próprio avatar por {formatBRL(SELF_USE_PRICE_CENTS)} cada (ou o seu
            preço, se for menor), sem repasse e sem aprovação.
          </li>
        </ul>
      </Card>
      <Card>
        <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-stone-100" />}>
          <Form />
        </Suspense>
      </Card>
    </main>
  );
}

async function Form() {
  await connection();
  return <CreatorSignup niches={NICHES} realistic={anamConfigured()} />;
}
