import { describe, expect, it } from "vitest";
import {
  alignEnvelopes,
  downsampleToInt16,
  editedDuration,
  editedToSource,
  envelope,
  initialSegments,
  keptSegments,
  sourceToEdited,
  splitAt,
  toggleRemoved,
} from "@/lib/studio";

describe("downsampleToInt16", () => {
  it("reduz 48 kHz para 24 kHz pela média e converte para 16 bits", () => {
    const out = downsampleToInt16(new Float32Array([1, 1, -1, -1, 0.5, 0.5]), 48_000, 24_000);
    expect(Array.from(out)).toEqual([32767, -32768, Math.round(0.5 * 32767)]);
  });

  it("não perde amostras na emenda entre pedaços (48 → 16 kHz)", () => {
    const carry = { pos: 0 };
    let total = 0;
    for (let i = 0; i < 10; i++) total += downsampleToInt16(new Float32Array(128), 48_000, 16_000, carry).length;
    expect(total).toBe(Math.floor((128 * 10) / 3));
  });

  it("44,1 kHz para 24 kHz dá a quantidade certa de amostras", () => {
    const carry = { pos: 0 };
    let total = 0;
    for (let i = 0; i < 100; i++) total += downsampleToInt16(new Float32Array(441), 44_100, 24_000, carry).length;
    expect(Math.abs(total - 24_000)).toBeLessThanOrEqual(1);
  });
});

describe("alignEnvelopes", () => {
  const rate = 1000;
  const speech = (n: number) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = Math.sin(i / 3) * (Math.floor(i / 250) % 3 ? 1 : 0.02) * (1 + Math.sin(i / 700));
    return out;
  };
  it("acha o atraso da voz que volta da Anam", () => {
    const mic = speech(6000);
    const late = new Float32Array(6000);
    late.set(mic.subarray(0, 6000 - 520), 520);
    const r = alignEnvelopes(envelope(mic, rate, 10), envelope(late, rate, 10), -50, 300);
    expect(r.lag).toBe(52);
    expect(r.score).toBeGreaterThan(0.9);
  });
  it("aceita defasagem negativa (o arquivo do avatar começou depois)", () => {
    const mic = speech(6000);
    const early = mic.subarray(300);
    const r = alignEnvelopes(envelope(mic, rate, 10), envelope(early, rate, 10), -50, 300);
    expect(r.lag).toBe(-30);
  });
});

describe("linha do tempo", () => {
  it("corta um trecho do meio e mapeia os tempos", () => {
    let segs = initialSegments(10);
    segs = splitAt(segs, 3);
    segs = splitAt(segs, 5);
    expect(segs).toHaveLength(3);
    segs = toggleRemoved(segs, 1);
    expect(keptSegments(segs)).toEqual([
      { start: 0, end: 3 },
      { start: 5, end: 10 },
    ]);
    expect(editedDuration(segs)).toBe(8);
    expect(editedToSource(segs, 2)).toBe(2);
    expect(editedToSource(segs, 3.5)).toBe(5.5);
    expect(sourceToEdited(segs, 4)).toBe(3);
    expect(sourceToEdited(segs, 6)).toBe(4);
  });

  it("junta trechos mantidos vizinhos e ignora divisões perto da borda", () => {
    let segs = splitAt(initialSegments(10), 4);
    expect(splitAt(segs, 4.1)).toHaveLength(2);
    expect(keptSegments(segs)).toEqual([{ start: 0, end: 10 }]);
    segs = toggleRemoved(toggleRemoved(segs, 0), 0);
    expect(editedDuration(segs)).toBe(10);
  });
});

describe("outfitRefusal", () => {
  it("aceita roupas comuns e recusa as impróprias", async () => {
    const { outfitRefusal } = await import("@/lib/outfit-presets");
    expect(outfitRefusal("camisa polo verde")).toBeNull();
    expect(outfitRefusal("nunca uso gravata")).toBeNull();
    expect(outfitRefusal("sutiã preto")).not.toBeNull();
    expect(outfitRefusal("Biquíni azul")).not.toBeNull();
    expect(outfitRefusal("ab")).not.toBeNull();
  });
});
