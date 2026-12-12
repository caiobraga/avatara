import { describe, expect, it } from "vitest";
import { parseLayout } from "../src/lib/recordings";
import { bubbleBox, clock, coverCrop, DEFAULT_BUBBLE, micLevel, sceneLayout, screenFrame } from "../src/lib/scene";

describe("screenFrame", () => {
  it("reduz a tela até o lado maior caber, em pixels pares", () => {
    expect(screenFrame(2560, 1440)).toEqual({ width: 1280, height: 720 });
    expect(screenFrame(1366, 768)).toEqual({ width: 1280, height: 720 });
    expect(screenFrame(1001, 601)).toEqual({ width: 1002, height: 602 });
  });

  it("tem um padrão para uma tela sem tamanho", () => {
    expect(screenFrame(0, 0)).toEqual({ width: 1280, height: 720 });
  });
});

describe("bubbleBox", () => {
  it("põe a câmera média embaixo à direita, com 2% de margem", () => {
    const b = bubbleBox(1280, 720, 640, 480, DEFAULT_BUBBLE);
    expect(b.w).toBe(384);
    expect(b.h).toBe(288);
    expect(b.x + b.w).toBe(1280 - 26);
    expect(b.y + b.h).toBe(720 - 26);
  });

  it("segue o canto escolhido", () => {
    const tl = bubbleBox(1280, 720, 640, 480, { ...DEFAULT_BUBBLE, corner: "tl" });
    expect([tl.x, tl.y]).toEqual([26, 26]);
    const tr = bubbleBox(1280, 720, 640, 480, { ...DEFAULT_BUBBLE, corner: "tr" });
    expect(tr.y).toBe(26);
    expect(tr.x + tr.w).toBe(1254);
  });

  it("no círculo, a caixa é quadrada", () => {
    const b = bubbleBox(1280, 720, 640, 480, { ...DEFAULT_BUBBLE, shape: "circle", size: "l" });
    expect(b.w).toBe(b.h);
    expect(b.w).toBe(486);
  });

  it("nunca passa da altura do quadro, mesmo com a câmera em pé", () => {
    const b = bubbleBox(1280, 400, 720, 1280, { ...DEFAULT_BUBBLE, size: "l" });
    expect(b.h).toBeLessThanOrEqual(400 - 2 * 26);
    expect(b.y).toBeGreaterThanOrEqual(0);
  });
});

describe("coverCrop", () => {
  it("corta as laterais de uma câmera deitada para o vídeo em pé", () => {
    const c = coverCrop(1280, 720, 720, 1280);
    expect(c.h).toBe(720);
    expect(c.w).toBeCloseTo(405, 0);
    expect(c.x).toBeCloseTo((1280 - 405) / 2, 0);
    expect(c.y).toBe(0);
  });

  it("não corta quando a proporção já é a mesma", () => {
    expect(coverCrop(720, 1280, 360, 640)).toEqual({ x: 0, y: 0, w: 720, h: 1280 });
  });
});

describe("sceneLayout", () => {
  it("guarda a caixa da câmera em frações, e o servidor aceita", () => {
    const box = bubbleBox(1280, 720, 640, 480, DEFAULT_BUBBLE);
    const layout = sceneLayout("screen_camera", box, 1280, 720);
    expect(layout.kind).toBe("screen");
    expect(parseLayout(JSON.stringify(layout))).toEqual(layout);
  });

  it("só a câmera é camera; só a tela não tem onde pôr o avatar", () => {
    expect(sceneLayout("camera", null, 720, 1280)).toEqual({ kind: "camera" });
    expect(sceneLayout("screen", null, 1280, 720)).toEqual({ kind: "upload" });
  });
});

describe("clock e micLevel", () => {
  it("escreve minutos e segundos", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(65.9)).toBe("1:05");
    expect(clock(-3)).toBe("0:00");
  });

  it("mede o volume de 0 a 1", () => {
    expect(micLevel([])).toBe(0);
    expect(micLevel([0, 0, 0])).toBe(0);
    expect(micLevel([0.1, -0.1, 0.1, -0.1])).toBeCloseTo(0.4);
    expect(micLevel([1, -1])).toBe(1);
  });
});
