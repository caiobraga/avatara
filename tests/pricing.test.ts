import { describe, expect, it } from "vitest";
import { formatMinutes, MIN_CHARGE_CENTS, quote, speechSeconds, videoMinutes } from "../src/lib/pricing";

const words = (n: number) => Array.from({ length: n }, () => "palavra").join(" ");

describe("videoMinutes", () => {
  it("um vídeo de até 60 s é 1 minuto (70 palavras: 28 s; 120: 48 s)", () => {
    expect(videoMinutes(words(70))).toBe(1);
    expect(videoMinutes(words(120))).toBe(1);
  });
  it("arredonda para cima: 61 s são 2 minutos", () => {
    expect(speechSeconds(words(153))).toBe(61);
    expect(videoMinutes(words(153))).toBe(2);
  });
  it("texto vazio ainda cobra 1 minuto", () => {
    expect(videoMinutes("")).toBe(1);
  });
});

describe("quote", () => {
  it("loja: minuto de plataforma + licença; o criador fica com a licença inteira", () => {
    const q = quote({ minutes: 1, licenseMinuteCents: 500, selfUse: false, minuteCents: 99 });
    expect(q).toEqual({
      minutes: 1,
      freeMinutes: 0,
      amountCents: 599,
      platformMinutesCents: 99,
      licenseCents: 500,
      platformFeeCents: 99,
      creatorShareCents: 500,
    });
  });
  it("live de 30 minutos multiplica tudo", () => {
    const q = quote({ minutes: 30, licenseMinuteCents: 500, selfUse: false, minuteCents: 99 });
    expect(q.amountCents).toBe(30 * 599);
    expect(q.creatorShareCents).toBe(30 * 500);
    expect(q.platformFeeCents).toBe(30 * 99);
  });
  it("uso próprio: só o minuto de plataforma, sem repasse", () => {
    const q = quote({ minutes: 30, licenseMinuteCents: 500, selfUse: true, minuteCents: 99 });
    expect(q.amountCents).toBe(2970);
    expect(q.licenseCents).toBe(0);
    expect(q.creatorShareCents).toBe(0);
    expect(q.platformFeeCents).toBe(2970);
  });
  it("uso próprio de 1 minuto respeita o piso do Pix", () => {
    const q = quote({ minutes: 1, licenseMinuteCents: 500, selfUse: true, minuteCents: 99 });
    expect(q.amountCents).toBe(MIN_CHARGE_CENTS);
    expect(q.platformFeeCents).toBe(MIN_CHARGE_CENTS);
  });
  it("as partes sempre somam o total, em centavos inteiros", () => {
    for (const license of [100, 333, 517, 9999]) {
      for (const minutes of [1, 2, 15, 120]) {
        const q = quote({ minutes, licenseMinuteCents: license, selfUse: false, minuteCents: 99 });
        expect(q.platformFeeCents + q.creatorShareCents).toBe(q.amountCents);
        expect(Number.isInteger(q.creatorShareCents)).toBe(true);
      }
    }
  });
});

describe("formatMinutes", () => {
  it("escreve minutos e horas", () => {
    expect(formatMinutes(1)).toBe("1 minuto");
    expect(formatMinutes(30)).toBe("30 minutos");
    expect(formatMinutes(120)).toBe("2 h");
  });
});

describe("minutos grátis do uso próprio", () => {
  it("cobre o vídeo inteiro: nada a pagar, sem o piso do Pix", () => {
    const q = quote({ minutes: 2, licenseMinuteCents: 500, selfUse: true, minuteCents: 2200, freeMinutesLeft: 3 });
    expect(q).toMatchObject({ minutes: 2, freeMinutes: 2, amountCents: 0, creatorShareCents: 0 });
  });
  it("cobre só o começo: paga os minutos que passam, só o minuto de plataforma", () => {
    const q = quote({ minutes: 5, licenseMinuteCents: 500, selfUse: true, minuteCents: 2200, freeMinutesLeft: 3 });
    expect(q).toMatchObject({ freeMinutes: 3, amountCents: 2 * 2200, creatorShareCents: 0 });
  });
  it("não vale para pedidos das lojas", () => {
    const q = quote({ minutes: 1, licenseMinuteCents: 500, selfUse: false, minuteCents: 2200, freeMinutesLeft: 3 });
    expect(q).toMatchObject({ freeMinutes: 0, amountCents: 2700 });
  });
});
