import { JsonLd } from "@/components/JsonLd";
import { Reveal } from "@/components/motion";
import type { Faq } from "@/lib/geo";
import { faqJsonLd } from "@/lib/structured-data";

/**
 * Perguntas frequentes da home: o mesmo array na tela e no JSON-LD (FAQPage),
 * então os dois dizem a mesma coisa, palavra por palavra. Componente de servidor:
 * o texto vai no HTML, para quem lê a página sem JavaScript.
 */
export function FaqSection({ faqs }: { faqs: Faq[] }) {
  return (
    <section aria-labelledby="faq-title" className="mx-auto w-full max-w-6xl px-4 pb-20">
      <JsonLd data={faqJsonLd(faqs)} />
      <Reveal>
        <h2 id="faq-title" className="text-center text-4xl font-black tracking-tight sm:text-6xl">
          Perguntas frequentes
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-center text-muted">Preço, licença, aprovação e pagamento, sem letra miúda.</p>
      </Reveal>
      <Reveal delay={120} className="mx-auto mt-10 max-w-3xl">
        <div className="space-y-3">
          {faqs.map((f) => (
            <details
              key={f.question}
              className="group rounded-3xl bg-white ring-1 ring-black/5 transition open:shadow-[0_24px_60px_-34px_rgba(46,52,120,0.45)]"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-3xl px-5 py-4 font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 sm:px-6 [&::-webkit-details-marker]:hidden">
                {f.question}
                {/* Ícone em SVG, sem texto: a pergunta fica limpa para quem lê só o HTML. */}
                <span
                  aria-hidden
                  className="grid size-7 shrink-0 place-items-center rounded-full bg-background text-brand-2 ring-1 ring-black/10 transition group-open:rotate-45"
                >
                  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </span>
              </summary>
              <p className="px-5 pb-5 text-sm leading-relaxed text-stone-600 sm:px-6">{f.answer}</p>
            </details>
          ))}
        </div>
      </Reveal>
    </section>
  );
}
