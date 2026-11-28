import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CreatorSignup } from "@/components/CreatorForms";
import { Card } from "@/components/ui";
import { anamConfigured } from "@/lib/anam";
import { heygenConfigured, listPortugueseVoices, listPublicLooks } from "@/lib/heygen";
import { NICHES } from "@/lib/personas";

export const metadata: Metadata = { title: "Licencie o seu avatar" };

export default function NewCreatorPage() {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 space-y-4">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Licencie o seu avatar</h1>
        <p className="mt-1 text-stone-600">
          Ganhe por vídeo sem gravar nada: você define o preço, o que não divulga e aprova cada roteiro.
        </p>
      </div>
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
  const [looks, voices] = heygenConfigured() && !anamConfigured()
    ? await Promise.all([listPublicLooks(48).catch(() => []), listPortugueseVoices().catch(() => [])])
    : [[], []];
  return (
    <CreatorSignup
      niches={NICHES}
      looks={looks.filter((l) => l.previewImageUrl).map((l) => ({ id: l.id, name: l.name, image: l.previewImageUrl! }))}
      voices={voices}
      realistic={anamConfigured()}
    />
  );
}
