import { describe, expect, it } from "vitest";
import {
  fitsPreserve,
  lightProblem,
  meanLuminance,
  pngDimensions,
  sharpestIndex,
  sharpness,
  squareCrop,
  type Pixels,
} from "../src/lib/portrait-photo";

/** Uma imagem w×h em cinza, com o valor de cada pixel dado por f(x, y). */
function image(w: number, h: number, f: (x: number, y: number) => number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = f(x, y);
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

describe("foto do avatar", () => {
  it("um quadro com bordas fortes é mais nítido que o mesmo quadro borrado", () => {
    const sharp = image(32, 32, (x, y) => ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 ? 230 : 30));
    const blurred = image(32, 32, (x) => 30 + (200 * x) / 31);
    expect(sharpness(sharp)).toBeGreaterThan(sharpness(blurred) * 10);
    expect(sharpness(image(32, 32, () => 128))).toBe(0);
  });

  it("escolhe o quadro mais nítido", () => {
    expect(sharpestIndex([3, 9, 4])).toBe(1);
    expect(sharpestIndex([])).toBe(-1);
  });

  it("recorta o maior quadrado do centro, deitado ou em pé", () => {
    expect(squareCrop(1920, 1080)).toEqual({ x: 420, y: 0, size: 1080 });
    expect(squareCrop(1080, 1920)).toEqual({ x: 0, y: 420, size: 1080 });
  });

  it("avisa de luz fraca ou estourada", () => {
    expect(meanLuminance(image(4, 4, () => 40))).toBeCloseTo(40);
    expect(lightProblem(40)).toMatch(/escuro/);
    expect(lightProblem(240)).toMatch(/claro/);
    expect(lightProblem(128)).toBeNull();
  });
});

/** O começo de um PNG w×h: assinatura e cabeçalho IHDR. */
function pngHeader(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const v = new DataView(b.buffer);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
}

describe("modo preserve da Anam", () => {
  it("lê o tamanho do PNG", () => {
    expect(pngDimensions(pngHeader(1152, 1152))).toEqual({ width: 1152, height: 1152 });
    expect(pngDimensions(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });
  it("só um PNG de exatamente 1152×1152 vai no preserve", () => {
    expect(fitsPreserve("image/png", pngHeader(1152, 1152))).toBe(true);
    expect(fitsPreserve("image/png", pngHeader(1080, 1080))).toBe(false);
    expect(fitsPreserve("image/jpeg", pngHeader(1152, 1152))).toBe(false);
  });
});
