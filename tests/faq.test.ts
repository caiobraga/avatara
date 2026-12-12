import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CREATOR_SHARE_PERCENT,
  demoPriceRange,
  FAQ,
  faqJsonLd,
  HOW_IT_WORKS,
  LIVE_SESSION_MAX_MINUTES,
  MIN_VIDEO_PRICE_CENTS,
} from "../src/lib/faq";
import { formatBRL, platformFeeBps, splitAmount } from "../src/lib/money";
import { PERSONAS } from "../src/lib/personas";
import { SELF_USE_PRICE_CENTS } from "../src/lib/self-use";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const allAnswers = FAQ.map((f) => f.answer).join("\n");

describe("perguntas frequentes", () => {
  it("tem de 6 a 8 perguntas, sem repetir", () => {
    expect(FAQ.length).toBeGreaterThanOrEqual(6);
    expect(FAQ.length).toBeLessThanOrEqual(8);
    expect(new Set(FAQ.map((f) => f.question)).size).toBe(FAQ.length);
  });

  it.each(FAQ)("$question tem pergunta e resposta", ({ question, answer }) => {
    expect(question.trim()).toMatch(/\?$/);
    expect(answer.trim().length).toBeGreaterThan(40);
  });

  it("o FAQPage do JSON-LD traz as mesmas perguntas e respostas, na mesma ordem", () => {
    const ld = faqJsonLd();
    expect(ld["@type"]).toBe("FAQPage");
    expect(ld["@id"]).toMatch(/\/#perguntas$/);
    expect(ld.mainEntity).toEqual(
      FAQ.map((f) => ({
        "@type": "Question",
        name: f.question,
        acceptedAnswer: { "@type": "Answer", text: f.answer },
      })),
    );
  });
});

describe("os números das respostas vêm do código", () => {
  it("o preço mínimo por vídeo é o mesmo das actions", () => {
    expect(source("src/app/actions.ts")).toContain(`const MIN_PRICE_CENTS = ${MIN_VIDEO_PRICE_CENTS};`);
    expect(allAnswers).toContain(formatBRL(MIN_VIDEO_PRICE_CENTS));
  });

  it("a faixa dos avatares de demonstração é a das personas", () => {
    const prices = PERSONAS.map((p) => p.priceCents);
    expect(demoPriceRange()).toEqual({ min: Math.min(...prices), max: Math.max(...prices) });
    expect(allAnswers).toContain(formatBRL(demoPriceRange().min));
    expect(allAnswers).toContain(formatBRL(demoPriceRange().max));
  });

  it("a parte do criador é a da taxa padrão da plataforma", () => {
    const { creatorShareCents } = splitAmount(10_000, platformFeeBps());
    expect(creatorShareCents / 100).toBe(CREATOR_SHARE_PERCENT);
    expect(allAnswers).toContain(`${CREATOR_SHARE_PERCENT}%`);
  });

  it("o plano reduzido e a duração da live batem com o código", () => {
    expect(allAnswers).toContain(formatBRL(SELF_USE_PRICE_CENTS));
    expect(source("src/lib/anam.ts")).toContain(`MAX_SESSION_SECONDS = ${LIVE_SESSION_MAX_MINUTES * 60};`);
    expect(allAnswers).toContain(`${LIVE_SESSION_MAX_MINUTES} minutos`);
  });
});

describe("como funciona", () => {
  it.each(HOW_IT_WORKS)("$title tem texto", ({ title, text }) => {
    expect(title.trim()).not.toBe("");
    expect(text.trim().length).toBeGreaterThan(20);
  });
});
