import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Gravação do vídeo pelo avatar da Anam (lib/recording.ts), num banco falso:
 * só uma aba reserva o pedido, o teto de sessões por aprovação, o token do
 * envio e o arquivo que vai para o R2.
 */
const state = vi.hoisted(() => ({
  row: null as null | Record<string, unknown>,
  /** O compare-and-set de cada update, na ordem: true aplica, false não acha linha. */
  updates: [] as boolean[],
  patches: [] as Record<string, unknown>[],
}));

vi.mock("@/db", () => {
  const select = () => {
    const q = {
      from: () => q,
      where: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(state.row ? [state.row] : []).then(ok, fail),
    };
    return q;
  };
  const update = () => {
    let patch: Record<string, unknown> = {};
    const run = () => {
      state.patches.push(patch);
      const ok = state.updates.length ? state.updates.shift()! : true;
      if (!ok || !state.row) return [];
      Object.assign(state.row, patch);
      return [{ id: state.row.id }];
    };
    const q = {
      set: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      where: () => q,
      returning: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, fail),
    };
    return q;
  };
  return { db: { select, update } };
});

const market = vi.hoisted(() => ({
  getOrder: vi.fn(),
  setStatus: vi.fn(),
  addOrderProductToLiveRoom: vi.fn(),
  hasLiveVideo: vi.fn(),
}));
vi.mock("../src/lib/market", () => market);

const media = vi.hoisted(() => ({ putBlob: vi.fn(), publicUrl: vi.fn() }));
vi.mock("../src/lib/media", () => media);

const anam = vi.hoisted(() => ({ createSessionToken: vi.fn() }));
vi.mock("../src/lib/anam", async (orig) => ({
  ...(await orig<typeof import("../src/lib/anam")>()),
  createSessionToken: anam.createSessionToken,
}));

import { AnamError } from "../src/lib/anam";
import {
  RECORDING_MAX_CLAIMS,
  RecordingError,
  saveRecording,
  startRecording,
  videoExtension,
} from "../src/lib/recording";

const sha = (t: string) => crypto.createHash("sha256").update(t).digest("hex");

function orderView(patch: Record<string, unknown> = {}) {
  return {
    id: "p1",
    status: "generating",
    script: { fala: "Oi, gente! Olha esse sérum.", bloqueado: false },
    videoAttempts: 2,
    recordingClaims: 0,
    creator: { name: "Luna", licenseActive: true, consentStatus: "accepted", anamAvatarId: "av", anamVoiceId: "vo" },
    ...patch,
  };
}

beforeEach(() => {
  state.row = { id: "p1", status: "generating", tokenHash: sha("tok"), attempt: 2, recordingTokenHash: sha("tok") };
  state.updates = [];
  state.patches = [];
  market.getOrder.mockResolvedValue(orderView());
  market.hasLiveVideo.mockReturnValue(true);
  market.setStatus.mockResolvedValue(true);
  market.addOrderProductToLiveRoom.mockResolvedValue(undefined);
  media.putBlob.mockImplementation(async (key: string) => key);
  media.publicUrl.mockImplementation((key: string) => `https://media.example/${key}`);
  anam.createSessionToken.mockResolvedValue("sess");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("videoExtension", () => {
  it("aceita MP4 e WebM, com ou sem codecs, e recusa o resto", () => {
    expect(videoExtension("video/mp4;codecs=avc1.42E01E,mp4a.40.2")).toBe("mp4");
    expect(videoExtension("video/webm; codecs=vp9,opus")).toBe("webm");
    expect(videoExtension("VIDEO/MP4")).toBe("mp4");
    expect(videoExtension("video/quicktime")).toBeNull();
    expect(videoExtension("")).toBeNull();
  });
});

describe("startRecording", () => {
  it("reserva o pedido e devolve a sessão, o token do envio e o roteiro", async () => {
    const out = await startRecording("p1");
    expect(out).toMatchObject({ sessionToken: "sess", script: "Oi, gente! Olha esse sérum." });
    expect(anam.createSessionToken).toHaveBeenCalledWith({ name: "Luna", avatarId: "av", voiceId: "vo" });
    // Só o hash do token vai para o banco.
    expect(state.patches[0].recordingTokenHash).toBe(sha(out.recordingToken));
    expect(state.patches[0].recordingStartedAt).toEqual(expect.any(String));
  });

  it("com outra aba gravando, recusa sem abrir sessão na Anam", async () => {
    state.updates = [false];
    await expect(startRecording("p1")).rejects.toMatchObject({ status: 409, message: "Outra aba já está gravando este vídeo." });
    expect(anam.createSessionToken).not.toHaveBeenCalled();
  });

  it("depois do teto de sessões, o pedido vai para failed", async () => {
    market.getOrder.mockResolvedValue(orderView({ recordingClaims: RECORDING_MAX_CLAIMS }));
    await expect(startRecording("p1")).rejects.toBeInstanceOf(RecordingError);
    expect(market.setStatus).toHaveBeenCalledWith("p1", ["generating"], expect.objectContaining({ status: "failed" }));
    expect(anam.createSessionToken).not.toHaveBeenCalled();
  });

  it("pedido fora de \"gerando\" ou avatar sem rosto realista: nada é reservado", async () => {
    market.getOrder.mockResolvedValueOnce(orderView({ status: "ready" }));
    await expect(startRecording("p1")).rejects.toMatchObject({ status: 409 });
    market.hasLiveVideo.mockReturnValueOnce(false);
    await expect(startRecording("p1")).rejects.toMatchObject({ status: 409 });
    expect(state.patches).toHaveLength(0);
  });

  it("se a Anam recusa, a reserva volta e o erro diz que estão ocupados", async () => {
    anam.createSessionToken.mockRejectedValueOnce(new AnamError("busy", 429));
    await expect(startRecording("p1")).rejects.toMatchObject({ status: 429 });
    expect(state.patches).toHaveLength(2);
    expect(state.patches[1]).toMatchObject({ recordingStartedAt: null, recordingTokenHash: null });
  });
});

describe("saveRecording", () => {
  const video = () => new Blob([new Uint8Array(1000)], { type: "video/mp4;codecs=avc1" });
  const thumb = () => new Blob([new Uint8Array(10)], { type: "image/jpeg" });

  it("guarda o vídeo e a capa no R2, marca pronto e põe o produto na sala", async () => {
    await saveRecording({ orderId: "p1", recordingToken: "tok", video: video(), thumbnail: thumb() });
    expect(media.putBlob).toHaveBeenCalledWith("videos/p1-v2.mp4", expect.any(Blob), "video/mp4");
    expect(media.putBlob).toHaveBeenCalledWith("videos/p1-v2.jpg", expect.any(Blob), "image/jpeg");
    expect(state.row).toMatchObject({
      status: "ready",
      videoUrl: "https://media.example/videos/p1-v2.mp4",
      thumbnailUrl: "https://media.example/videos/p1-v2.jpg",
      recordingTokenHash: null,
    });
    expect(market.addOrderProductToLiveRoom).toHaveBeenCalledWith("p1");
  });

  it("token de outra gravação: recusa sem gravar nada", async () => {
    await expect(saveRecording({ orderId: "p1", recordingToken: "outro", video: video(), thumbnail: null })).rejects.toMatchObject({
      status: 409,
    });
    expect(media.putBlob).not.toHaveBeenCalled();
  });

  it("formato que não é MP4 nem WebM: recusa", async () => {
    const mov = new Blob([new Uint8Array(10)], { type: "video/quicktime" });
    await expect(saveRecording({ orderId: "p1", recordingToken: "tok", video: mov, thumbnail: null })).rejects.toMatchObject({
      status: 415,
    });
  });

  it("sem R2, não marca o pedido como pronto", async () => {
    media.putBlob.mockResolvedValue(null);
    await expect(saveRecording({ orderId: "p1", recordingToken: "tok", video: video(), thumbnail: null })).rejects.toMatchObject({
      status: 503,
    });
    expect(state.row?.status).toBe("generating");
  });
});
