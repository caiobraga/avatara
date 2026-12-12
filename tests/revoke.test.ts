import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * revokeConsent num banco falso: a licença desliga primeiro (com os pedidos
 * recusados na mesma transação), depois o rosto é apagado, e só então os
 * campos são limpos. Uma falha no meio não deixa a licença ativa.
 */
const state = vi.hoisted(() => ({
  creator: null as null | Record<string, unknown>,
  attempts: [] as Record<string, unknown>[],
  /** O que aconteceu, na ordem: "batch1", "anam", "outfits", "videos", "blobs", "batch2". */
  log: [] as string[],
  writes: [] as { table: string; patch: Record<string, unknown>; where: unknown }[],
  batches: 0,
  /** Número do db.batch que falha (1 ou 2), para simular o D1 caindo no meio. */
  failBatch: 0,
  /** O compare-and-set da licença não acha a linha (outra escrita mudou o status). */
  casMisses: false,
}));

vi.mock("@/db", async () => {
  const schema = await import("../src/db/schema");
  const name = (t: unknown) =>
    t === schema.creators ? "creators" : t === schema.orders ? "orders" : t === schema.creatorConsents ? "consents" : "outro";
  const select = () => {
    let table = "";
    const q = {
      from: (t: unknown) => {
        table = name(t);
        return q;
      },
      where: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) =>
        Promise.resolve(table === "creators" ? (state.creator ? [{ ...state.creator }] : []) : state.attempts).then(ok, fail),
    };
    return q;
  };
  const update = (t: unknown) => {
    const table = name(t);
    let patch: Record<string, unknown> = {};
    let where: unknown;
    const run = () => {
      state.writes.push({ table, patch, where });
      if (table === "creators" && state.creator) {
        if (patch.consentStatus === "revoked" && state.casMisses) return [];
        Object.assign(state.creator, patch);
        return [{ id: state.creator.id }];
      }
      if (table === "consents" && "videoKey" in patch) {
        for (const a of state.attempts) Object.assign(a, { videoKey: null, frameKey: null });
      }
      return [];
    };
    const q = {
      set: (p: Record<string, unknown>) => {
        patch = p;
        return q;
      },
      where: (w: unknown) => {
        where = w;
        return q;
      },
      returning: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, fail),
    };
    return q;
  };
  const batch = async (items: PromiseLike<unknown>[]) => {
    state.batches += 1;
    state.log.push(`batch${state.batches}`);
    if (state.failBatch === state.batches) throw new Error("D1 fora do ar");
    const out = [];
    for (const item of items) out.push(await item);
    return out;
  };
  return { db: { select, update, batch } };
});
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ ctx: { waitUntil: () => {} }, env: {} }) }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

const fx = vi.hoisted(() => ({
  deleteAvatar: vi.fn(),
  deleteAllOutfits: vi.fn(),
  deleteCreatorVideos: vi.fn(),
  deleteBlobs: vi.fn(),
}));
vi.mock("../src/lib/anam", async (orig) => ({
  ...(await orig<typeof import("../src/lib/anam")>()),
  deleteAvatar: fx.deleteAvatar,
}));
vi.mock("../src/lib/outfits", () => ({ deleteAllOutfits: fx.deleteAllOutfits }));
vi.mock("../src/lib/videos", () => ({ deleteCreatorVideos: fx.deleteCreatorVideos }));
vi.mock("../src/lib/media", async (orig) => ({
  ...(await orig<typeof import("../src/lib/media")>()),
  deleteBlobs: fx.deleteBlobs,
}));

import { ConsentError, revokeConsent } from "../src/lib/consent";
import { PLACEHOLDER_PORTRAIT } from "../src/lib/looks";

const BASE = "https://media.avatara.test";
const dialect = new SQLiteSyncDialect();

beforeEach(() => {
  vi.stubEnv("MEDIA_PUBLIC_URL", BASE);
  state.creator = {
    id: "c1",
    handle: "@Luna.Lu",
    demo: false,
    consentStatus: "accepted",
    licenseActive: true,
    anamAvatarId: "anam1",
    anamVoiceId: "voz1",
    imageUrl: `${BASE}/avatars/luna.lu-anam1.jpg`,
    previewVideoUrl: `${BASE}/avatars/luna.lu-anam1-idle.mp4`,
    liveAvatar: { gender: "F" },
  };
  state.attempts = [{ id: "a1", videoKey: "consents/c1/a1.webm", frameKey: "consents/c1/a1.jpg" }];
  state.log = [];
  state.writes = [];
  state.batches = 0;
  state.failBatch = 0;
  state.casMisses = false;
  fx.deleteAvatar.mockImplementation(async () => void state.log.push("anam"));
  fx.deleteAllOutfits.mockImplementation(async () => void state.log.push("outfits"));
  fx.deleteCreatorVideos.mockImplementation(async () => void state.log.push("videos"));
  fx.deleteBlobs.mockImplementation(async () => void state.log.push("blobs"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("revokeConsent", () => {
  it("desliga a licença e recusa os pedidos antes de apagar qualquer coisa", async () => {
    await revokeConsent("c1");
    expect(state.log).toEqual(["batch1", "anam", "outfits", "videos", "blobs", "batch2"]);
    const [license, orders] = state.writes;
    expect(license).toMatchObject({ table: "creators", patch: { consentStatus: "revoked", licenseActive: false } });
    expect(orders.table).toBe("orders");
    expect(orders.patch).toMatchObject({ status: "rejected", statusReason: "O criador revogou a licença do avatar." });
  });

  it("recusa também os pedidos que esperavam a gravação, não só a aprovação", async () => {
    await revokeConsent("c1");
    const orders = state.writes.find((w) => w.table === "orders")!;
    const { params } = dialect.sqlToQuery(orders.where as Parameters<typeof dialect.sqlToQuery>[0]);
    expect(params).toEqual(expect.arrayContaining(["awaiting_creator", "generating"]));
  });

  it("apaga a foto do quadro do consentimento, que fica no R2 depois do retrato da Anam", async () => {
    await revokeConsent("c1");
    expect(fx.deleteBlobs).toHaveBeenCalledWith(
      expect.arrayContaining([
        "avatars/luna.lu-c1-foto.jpg",
        "avatars/luna.lu-anam1.jpg",
        "avatars/luna.lu-anam1-idle.mp4",
        "consents/c1/a1.webm",
        "consents/c1/a1.jpg",
      ]),
    );
    expect(fx.deleteAvatar).toHaveBeenCalledWith("anam1");
    expect(state.creator).toMatchObject({
      consentStatus: "revoked",
      licenseActive: false,
      anamAvatarId: null,
      imageUrl: PLACEHOLDER_PORTRAIT,
      previewVideoUrl: null,
    });
  });

  it("uma falha na Anam ou nos visuais não para o resto da limpeza", async () => {
    fx.deleteAvatar.mockRejectedValue(new Error("Anam fora"));
    fx.deleteAllOutfits.mockRejectedValue(new Error("R2 fora"));
    await revokeConsent("c1");
    expect(fx.deleteCreatorVideos).toHaveBeenCalled();
    expect(fx.deleteBlobs).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("consent.anam_delete_failed"));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("consent.outfits_delete_failed"));
    expect(state.creator).toMatchObject({ consentStatus: "revoked", anamAvatarId: null });
  });

  it("se o banco cai no fim, a licença já está desligada, e tentar de novo termina a limpeza", async () => {
    state.failBatch = 2;
    await expect(revokeConsent("c1")).rejects.toThrow("D1 fora do ar");
    expect(state.creator).toMatchObject({ consentStatus: "revoked", licenseActive: false, anamAvatarId: "anam1" });

    state.failBatch = 0;
    fx.deleteAvatar.mockClear();
    await revokeConsent("c1");
    expect(fx.deleteAvatar).toHaveBeenCalledWith("anam1");
    expect(state.creator).toMatchObject({ anamAvatarId: null, imageUrl: PLACEHOLDER_PORTRAIT });
  });

  it("num avatar já revogado e limpo, não faz nada", async () => {
    Object.assign(state.creator!, {
      consentStatus: "revoked",
      licenseActive: false,
      anamAvatarId: null,
      imageUrl: PLACEHOLDER_PORTRAIT,
      previewVideoUrl: null,
    });
    state.attempts = [{ id: "a1", videoKey: null, frameKey: null }];
    await revokeConsent("c1");
    expect(state.batches).toBe(0);
    expect(fx.deleteBlobs).not.toHaveBeenCalled();
  });

  it("se outra escrita mudou o status e não revogou, não apaga nada", async () => {
    state.casMisses = true;
    await expect(revokeConsent("c1")).rejects.toBeInstanceOf(ConsentError);
    expect(fx.deleteAvatar).not.toHaveBeenCalled();
    expect(fx.deleteBlobs).not.toHaveBeenCalled();
  });

  it("avatar de demonstração não é revogado", async () => {
    state.creator!.demo = true;
    await expect(revokeConsent("c1")).rejects.toBeInstanceOf(ConsentError);
    expect(state.batches).toBe(0);
  });
});
