import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A medição da live (lib/live.ts): as contas puras e, com um banco e uma Anam
 * falsos, as regras de abrir e fechar uma sessão.
 */
const state = vi.hoisted(() => ({
  order: null as Record<string, unknown> | null,
  patches: [] as Record<string, unknown>[],
  updated: true,
}));
const anam = vi.hoisted(() => ({
  createSessionToken: vi.fn(),
  findSessionsByLabel: vi.fn(),
  stopSession: vi.fn(),
}));

vi.mock("@/db", () => {
  const update = () => {
    const q = {
      set: (p: Record<string, unknown>) => {
        state.patches.push(p);
        return q;
      },
      where: () => q,
      returning: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(state.updated ? [{ id: "l1" }] : []).then(ok, fail),
    };
    return q;
  };
  return { db: { update } };
});
vi.mock("../src/lib/anam", () => ({
  AnamError: class extends Error {},
  ...anam,
}));
vi.mock("../src/lib/market", () => ({
  getOrder: async () => state.order,
  hasLiveVideo: (c: { licenseActive: boolean; anamAvatarId: string | null }) => Boolean(c.licenseActive && c.anamAvatarId),
}));

import {
  anamUsedSeconds,
  displayRemaining,
  LiveError,
  liveBlockReason,
  remainingSeconds,
  sessionRefund,
  startLiveSession,
  tickLive,
  hasLiveMinutes,
} from "../src/lib/live";
import type { OrderView } from "../src/lib/market";

const now = new Date("2026-12-11T12:00:00Z");
const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

function liveOrder(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "l1",
    kind: "live",
    status: "ready",
    billedMinutes: 30,
    liveUsedSeconds: 0,
    liveTickAt: null,
    liveSessionLabel: null,
    liveSessionStartedAt: null,
    liveSessionReservedSeconds: 0,
    creator: { name: "Lu", licenseActive: true, consentStatus: "accepted", anamAvatarId: "a1", anamVoiceId: "v1" },
    ...patch,
  };
}

describe("contas da live", () => {
  it("o que resta é o pacote menos o usado, nunca negativo", () => {
    expect(remainingSeconds({ billedMinutes: 30, liveUsedSeconds: 100 })).toBe(1700);
    expect(remainingSeconds({ billedMinutes: 1, liveUsedSeconds: 90 })).toBe(0);
  });

  it("a tela soma o que a reserva ainda não gastou", () => {
    const o = {
      billedMinutes: 30,
      liveUsedSeconds: 600, // a reserva de 600 s já está aqui
      liveSessionLabel: "x",
      liveSessionStartedAt: new Date(now.getTime() - 100_000).toISOString(),
      liveSessionReservedSeconds: 600,
    };
    expect(displayRemaining(o, now)).toBe(1200 + 500);
    expect(displayRemaining({ ...o, liveSessionLabel: null }, now)).toBe(1200);
  });

  it("soma as sessões da Anam; uma ativa conta até agora", () => {
    const sessions = [
      { startTime: null, endTime: null, sessionLengthMs: 61_200 },
      { startTime: new Date(now.getTime() - 30_000).toISOString(), endTime: null, sessionLengthMs: null },
    ];
    expect(anamUsedSeconds(sessions, now)).toBe(62 + 30);
  });

  it("devolve a reserva não usada, nunca mais que ela", () => {
    expect(sessionRefund(600, [{ startTime: null, endTime: null, sessionLengthMs: 120_000 }], now)).toBe(480);
    expect(sessionRefund(600, [{ startTime: null, endTime: null, sessionLengthMs: 900_000 }], now)).toBe(0);
    expect(sessionRefund(600, [], now)).toBe(600);
  });

  it("diz por que a live não pode ir ao ar", () => {
    expect(liveBlockReason(liveOrder() as unknown as OrderView)).toBeNull();
    expect(liveBlockReason(liveOrder({ status: "awaiting_creator" }) as unknown as OrderView)).toMatch(/liberada/);
    const paused = liveOrder({ creator: { licenseActive: false, consentStatus: "accepted", anamAvatarId: "a1" } });
    expect(liveBlockReason(paused as unknown as OrderView)).toMatch(/pausou/);
  });
});

describe("abrir e fechar uma sessão", () => {
  beforeEach(() => {
    state.patches = [];
    state.updated = true;
    anam.createSessionToken.mockReset().mockResolvedValue("tok");
    anam.findSessionsByLabel.mockReset();
    anam.stopSession.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("reserva a sessão inteira e dá à Anam a reserva como teto, com uma sessão por token", async () => {
    state.order = liveOrder({ liveUsedSeconds: 1500 }); // restam 300 s
    const res = await startLiveSession("l1");
    expect(res).toEqual({ sessionToken: "tok", remaining: 300 });
    expect(state.patches[0]).toMatchObject({ liveSessionReservedSeconds: 300 });
    expect(anam.createSessionToken).toHaveBeenCalledWith(
      expect.objectContaining({ maxSessionSeconds: 300, maxSessions: 1, clientLabel: state.patches[0].liveSessionLabel }),
    );
  });

  it("não abre uma segunda sessão enquanto outra aba está no ar", async () => {
    state.order = liveOrder({ liveSessionLabel: "x", liveSessionStartedAt: ago(20), liveTickAt: ago(5) });
    await expect(startLiveSession("l1")).rejects.toThrow(/outra aba/);
    expect(anam.createSessionToken).not.toHaveBeenCalled();
  });

  it("não abre com menos de 30 s no pacote", async () => {
    state.order = liveOrder({ billedMinutes: 1, liveUsedSeconds: 40 });
    await expect(startLiveSession("l1")).rejects.toThrow(LiveError);
    expect(anam.createSessionToken).not.toHaveBeenCalled();
  });

  it("sem token da Anam, devolve a reserva", async () => {
    state.order = liveOrder();
    anam.createSessionToken.mockRejectedValue(new Error("fora"));
    await expect(startLiveSession("l1")).rejects.toThrow(/abrir o avatar/);
    expect(state.patches.at(-1)).toMatchObject({ liveSessionLabel: null, liveSessionReservedSeconds: 0 });
  });

  it("ao fechar, encerra na Anam a sessão que segue ativa e acerta a conta", async () => {
    state.order = liveOrder({ liveSessionLabel: "x", liveSessionStartedAt: ago(200), liveSessionReservedSeconds: 600 });
    anam.findSessionsByLabel.mockResolvedValue([
      { id: "s1", clientLabel: "x", startTime: ago(190), endTime: null, sessionLengthMs: null },
    ]);
    await tickLive("l1", true);
    expect(anam.stopSession).toHaveBeenCalledWith("s1");
    expect(state.patches.at(-1)).toMatchObject({ liveSessionLabel: null, liveSessionReservedSeconds: 0 });
  });

  it("uma sessão que ainda não apareceu na Anam fica cobrada enquanto o token vale", async () => {
    state.order = liveOrder({ liveSessionLabel: "x", liveSessionStartedAt: ago(10), liveSessionReservedSeconds: 600 });
    anam.findSessionsByLabel.mockResolvedValue([]);
    await tickLive("l1", true);
    expect(state.patches).toHaveLength(0);
  });

  it("com a licença pausada, a batida encerra a sessão e diz o motivo", async () => {
    state.order = liveOrder({
      liveSessionLabel: "x",
      liveSessionStartedAt: ago(200),
      liveSessionReservedSeconds: 600,
      creator: { licenseActive: false, consentStatus: "accepted", anamAvatarId: "a1" },
    });
    anam.findSessionsByLabel.mockResolvedValue([
      { id: "s1", clientLabel: "x", startTime: ago(190), endTime: null, sessionLengthMs: null },
    ]);
    const res = await tickLive("l1");
    expect(res.stop).toMatch(/pausou/);
    expect(anam.stopSession).toHaveBeenCalledWith("s1");
  });

  it("uma batida comum só marca o sinal de vida", async () => {
    state.order = liveOrder({ liveSessionLabel: "x", liveSessionStartedAt: ago(30), liveSessionReservedSeconds: 600, liveUsedSeconds: 600 });
    const res = await tickLive("l1");
    expect(Object.keys(state.patches[0])).toEqual(["liveTickAt"]);
    expect(res.remaining).toBeGreaterThan(1700);
    expect(anam.findSessionsByLabel).not.toHaveBeenCalled();
  });
});

describe("minutos medidos pela Anam", () => {
  it("valem para a live e para gravar ao vivo com o avatar, não para os outros vídeos", () => {
    expect(hasLiveMinutes({ kind: "live", format: "head" })).toBe(true);
    expect(hasLiveMinutes({ kind: "video", format: "live_record" })).toBe(true);
    expect(hasLiveMinutes({ kind: "video", format: "avatar_voice" })).toBe(false);
  });
});
