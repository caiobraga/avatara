import { describe, expect, it } from "vitest";
import {
  AVATAR_STALL_SECONDS,
  alignEnvelopes,
  avatarVoiceCut,
  downsampleToInt16,
  editedDuration,
  editedToSource,
  envelope,
  initialSegments,
  keptSegments,
  sourceToEdited,
  splitAt,
  stitchVoice,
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

describe("silêncios longos", () => {
  it("acha pausas longas e corta com respiro", async () => {
    const { longSilences, removeRanges, initialSegments, editedDuration } = await import("@/lib/studio");
    // 10 ms por janela: 2 s de fala, 3 s de silêncio, 2 s de fala, 0,5 s de silêncio, 1 s de fala.
    const env = new Float32Array([...Array(200).fill(0.2), ...Array(300).fill(0.001), ...Array(200).fill(0.2), ...Array(50).fill(0.001), ...Array(100).fill(0.2)]);
    const cuts = longSilences(env, 10);
    expect(cuts).toHaveLength(1);
    expect(cuts[0].start).toBeCloseTo(2.3, 5);
    expect(cuts[0].end).toBeCloseTo(4.7, 5);
    const segs = removeRanges(initialSegments(8.5), cuts);
    expect(editedDuration(segs)).toBeCloseTo(8.5 - 2.4, 5);
  });
});

describe("silêncios com ruído de fundo", () => {
  it("acha a pausa mesmo com chiado constante", async () => {
    const { longSilences } = await import("@/lib/studio");
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const noise = () => 0.015 + rnd() * 0.006;
    const env = new Float32Array([...Array.from({ length: 200 }, () => 0.15 + rnd() * 0.05), ...Array.from({ length: 300 }, noise), ...Array.from({ length: 200 }, () => 0.15 + rnd() * 0.05)]);
    expect(longSilences(env, 10)).toHaveLength(1);
  });
  it("não corta nada numa fala contínua", async () => {
    const { longSilences } = await import("@/lib/studio");
    const env = new Float32Array(Array.from({ length: 800 }, (_, i) => 0.1 + 0.08 * Math.sin(i / 7)));
    expect(longSilences(env, 10)).toHaveLength(0);
  });
});

describe("sincronia pela boca", () => {
  const speechLike = (n: number, start = 3) => {
    let seed = start;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const out = new Float32Array(n);
    let on = false;
    for (let i = 0; i < n; i++) {
      if (rnd() < 0.08) on = !on;
      out[i] = on ? 0.3 + 0.2 * rnd() : 0.01 * rnd();
    }
    return out;
  };
  it("acha o atraso de uma boca que segue a voz", async () => {
    const { lipOffset, LIP_FPS } = await import("@/components/studio/lipsync");
    const voice = speechLike(LIP_FPS * 40);
    const jaw = new Float32Array(voice.length);
    for (let i = 0; i < jaw.length; i++) jaw[i] = (voice[i - 18] ?? 0) * 0.8;
    expect(lipOffset(voice, jaw)).toBeCloseTo(18 / LIP_FPS, 5);
  });
  it("não inventa atraso quando a boca não segue a voz", async () => {
    const { lipOffset, LIP_FPS } = await import("@/components/studio/lipsync");
    const voice = speechLike(LIP_FPS * 40);
    const jaw = speechLike(LIP_FPS * 40, 99);
    expect(lipOffset(voice, jaw)).toBeNull();
  });
});

describe("queda do avatar", () => {
  const rate = 100;
  const tone = (n: number, v: number) => new Float32Array(n).fill(v);

  it("avatarVoiceCut corta logo depois do último som antes da queda", () => {
    // 10 ms por janela: som até 2 s, mudo de 2 s a 5 s (a conexão travada), queda em 5 s.
    const env = new Float32Array(500);
    env.fill(0.2, 0, 200);
    expect(avatarVoiceCut(env, 10, 5)).toBeCloseTo(2.1, 5);
  });

  it("avatarVoiceCut não volta mais que AVATAR_STALL_SECONDS antes da queda", () => {
    const env = new Float32Array(3000);
    env.fill(0.2, 0, 100);
    expect(avatarVoiceCut(env, 10, 30)).toBeCloseTo(30 - AVATAR_STALL_SECONDS, 5);
  });

  it("stitchVoice usa o avatar até o corte e o microfone depois, no relógio do avatar", () => {
    // O avatar tem 2 s; o microfone tem 4 s e aparece no avatar 0,5 s depois (base).
    const avatar = tone(2 * rate, 0.5);
    const mic = tone(4 * rate, 0.5);
    const out = stitchVoice(avatar, mic, rate, 0.5, 1);
    expect(out.length).toBe(4.5 * rate);
    expect(out[50]).toBeCloseTo(0.5);
    // Depois do corte: o microfone com o mesmo volume do avatar.
    expect(out[3 * rate]).toBeCloseTo(0.5);
    expect(out[out.length - 1]).toBeCloseTo(0.5);
  });

  it("stitchVoice iguala o volume do microfone ao da voz do avatar", () => {
    const out = stitchVoice(tone(2 * rate, 0.4), tone(4 * rate, 0.1), rate, 0, 1);
    expect(out[3 * rate]).toBeCloseTo(0.4);
  });
});
