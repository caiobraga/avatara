import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

const { isRecordingType, recordingExt, recordingKey, recordingSeconds, recordingTitle, RECORDING_TITLE_MAX } = await import(
  "../src/lib/recordings"
);

describe("gravações do criador", () => {
  it("aceita só os vídeos que o navegador grava ou o celular manda", () => {
    expect(isRecordingType("video/webm")).toBe(true);
    expect(isRecordingType("video/mp4")).toBe(true);
    expect(isRecordingType("video/quicktime")).toBe(true);
    expect(isRecordingType("text/html")).toBe(false);
    expect(isRecordingType("image/png")).toBe(false);
    expect(recordingExt("video/quicktime")).toBe("mov");
    expect(recordingExt("video/webm")).toBe("webm");
  });

  it("guarda cada arquivo na pasta do criador, com nome novo", () => {
    const a = recordingKey("abc", "video/webm");
    expect(a).toMatch(/^recordings\/abc-[^/]+\.webm$/);
    expect(recordingKey("abc", "video/webm")).not.toBe(a);
  });

  it("limpa o título e dá um nome quando vem vazio", () => {
    expect(recordingTitle("  Unboxing\n do   sérum ")).toBe("Unboxing do sérum");
    expect(recordingTitle("x".repeat(200))).toHaveLength(RECORDING_TITLE_MAX);
    expect(recordingTitle("   ", new Date("2026-12-12T15:00:00Z"))).toMatch(/^Gravação de 12/);
  });

  it("aceita só uma duração válida", () => {
    expect(recordingSeconds("42.6")).toBe(43);
    expect(recordingSeconds("0")).toBeNull();
    expect(recordingSeconds("abc")).toBeNull();
    expect(recordingSeconds(null)).toBeNull();
    expect(recordingSeconds("99999")).toBe(600);
  });
});

describe("layout da gravação", async () => {
  const { parseLayout } = await import("../src/lib/recordings");
  it("guarda o quadro da câmera de uma gravação da tela", () => {
    expect(parseLayout(JSON.stringify({ kind: "screen", box: { x: 0.64, y: 0.6, w: 0.34, h: 0.38 } }))).toEqual({
      kind: "screen",
      box: { x: 0.64, y: 0.6, w: 0.34, h: 0.38 },
    });
    expect(parseLayout('{"kind":"camera"}')).toEqual({ kind: "camera" });
  });
  it("recusa um quadro fora do vídeo ou lixo", () => {
    expect(parseLayout(JSON.stringify({ kind: "screen", box: { x: 0.9, y: 0.6, w: 0.34, h: 0.38 } }))).toEqual({ kind: "upload" });
    expect(parseLayout(JSON.stringify({ kind: "screen", box: { x: -1, y: 0, w: 0.5, h: 0.5 } }))).toEqual({ kind: "upload" });
    expect(parseLayout("<script>")).toEqual({ kind: "upload" });
    expect(parseLayout(null)).toEqual({ kind: "upload" });
  });
});
