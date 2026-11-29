import { describe, expect, it } from "vitest";
import {
  bubbleRect,
  formatClock,
  outputSize,
  pickFormat,
  recordingFileName,
  splitScript,
} from "@/lib/presentation";

describe("splitScript", () => {
  it("um trecho por parágrafo, sem espaços sobrando", () => {
    expect(splitScript("Oi!\n  tudo bem?\n\n\n Segundo   trecho. \n \nFim")).toEqual([
      "Oi! tudo bem?",
      "Segundo trecho.",
      "Fim",
    ]);
  });
  it("roteiro vazio não tem trechos", () => {
    expect(splitScript(" \n\n ")).toEqual([]);
  });
});

describe("outputSize", () => {
  it("tela Retina vira no máximo 1920 de largura, com lados pares", () => {
    expect(outputSize(3024, 1964)).toEqual({ width: 1920, height: 1246 });
  });
  it("tela pequena fica como está", () => {
    expect(outputSize(1280, 721)).toEqual({ width: 1280, height: 722 });
  });
});

describe("bubbleRect", () => {
  it("padrão: embaixo à direita, 3:4, dentro do quadro", () => {
    const r = bubbleRect(1920, 1080, { corner: "bottom-right", size: "M", shape: "rect" });
    expect(r.h).toBe(432);
    expect(r.w).toBe(324);
    expect(r.x + r.w).toBe(1920 - 32);
    expect(r.y + r.h).toBe(1080 - 32);
  });
  it("círculo em cima à esquerda", () => {
    const r = bubbleRect(1920, 1080, { corner: "top-left", size: "M", shape: "circle" });
    expect(r.w).toBe(r.h);
    expect(r.r).toBe(r.w / 2);
    expect([r.x, r.y]).toEqual([32, 32]);
  });
  it("vídeo em pé: o avatar não passa de 40% da largura", () => {
    const r = bubbleRect(720, 1560, { corner: "bottom-left", size: "L", shape: "rect" });
    expect(r.w).toBeLessThanOrEqual(288);
    expect(r.x).toBeGreaterThanOrEqual(0);
  });
});

describe("pickFormat", () => {
  it("prefere MP4", () => {
    expect(pickFormat(() => true)?.extension).toBe("mp4");
  });
  it("cai para WebM", () => {
    expect(pickFormat((m) => m.startsWith("video/webm"))?.mimeType).toBe("video/webm;codecs=vp9,opus");
  });
  it("sem formato, null", () => {
    expect(pickFormat(() => false)).toBeNull();
  });
});

it("nome do arquivo sem acento e com data", () => {
  expect(recordingFileName("Lú Beleza!", new Date(2026, 10, 29, 9, 5), "mp4")).toBe(
    "apresentacao-lu-beleza-2026-11-29-0905.mp4",
  );
});

it("relógio", () => {
  expect(formatClock(65_400)).toBe("1:05");
});
