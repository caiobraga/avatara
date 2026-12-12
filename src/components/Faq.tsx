import { Reveal } from "@/components/motion";
import { FAQ, HOW_IT_WORKS } from "@/lib/faq";

/**
 * "Como funciona" e "Perguntas frequentes" da home: texto simples, sempre no
 * HTML (sem abas nem acordeão), com títulos em ordem (h2, depois h3).
 */

export function HowItWorks() {
  return (
    <section aria-labelledby="como-funciona" className="mx-auto w-full max-w-6xl px-4 pb-20">
      <Reveal>
        <h2 id="como-funciona" className="text-center text-4xl font-black tracking-tight sm:text-6xl">
          Como funciona
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-center text-muted">Do consentimento ao Pix, em quatro passos.</p>
      </Reveal>
      <ol className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {HOW_IT_WORKS.map(({ title, text }, i) => (
          <Reveal as="li" key={title} delay={i * 100}>
            {/* O número vem do CSS: a lista numerada já diz o passo, sem repetir o texto. */}
            <div
              data-step={i + 1}
              className="card-sheen h-full rounded-[28px] p-6 ring-1 ring-black/5 transition duration-300 before:text-brand before:block before:text-4xl before:font-black before:content-[attr(data-step)] hover:-translate-y-1"
            >
              <h3 className="mt-4 font-semibold">{title}</h3>
              <p className="mt-2 text-sm text-foreground/75">{text}</p>
            </div>
          </Reveal>
        ))}
      </ol>
    </section>
  );
}

export function Faq() {
  return (
    <section id="perguntas" aria-labelledby="perguntas-titulo" className="mx-auto w-full max-w-6xl scroll-mt-20 px-4 pb-20">
      <div className="grid gap-10 lg:grid-cols-[1fr_2fr]">
        <Reveal>
          <h2 id="perguntas-titulo" className="text-4xl font-black tracking-tight sm:text-5xl">
            Perguntas frequentes
          </h2>
          <p className="mt-3 max-w-sm text-muted">O que criadores, lojistas e o público mais perguntam sobre o Avatara.</p>
        </Reveal>
        <div className="divide-y divide-black/10 border-y border-black/10">
          {FAQ.map(({ question, answer }, i) => (
            <Reveal key={question} delay={Math.min(i, 3) * 80} className="py-6">
              <h3 className="text-lg font-bold tracking-tight">{question}</h3>
              <p className="mt-2 text-foreground/75">{answer}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
