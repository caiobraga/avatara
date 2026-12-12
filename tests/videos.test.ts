import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Envio em partes de "Meus vídeos" (lib/videos.ts), num banco e num R2 falsos:
 * nenhuma parte além das que o tamanho declarado pede, o corpo só é lido
 * depois do dono e do Content-Length, e um arquivo montado maior do que o
 * declarado é apagado.
 */
const state = vi.hoisted(() => ({
  row: null as null | Record<string, unknown>,
  cookie: "",
  assembledSize: 0,
  deletedRow: false,
  deletedKeys: [] as string[],
  uploaded: [] as number[],
}));

vi.mock("@/db", () => {
  const chain = (run: () => unknown) => {
    const q = {
      from: () => q,
      set: (p: Record<string, unknown>) => {
        if (state.row) Object.assign(state.row, p);
        return q;
      },
      where: () => q,
      then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, fail),
    };
    return q;
  };
  return {
    db: {
      select: () => chain(() => (state.row ? [state.row] : [])),
      update: () => chain(() => []),
      delete: () => chain(() => void (state.deletedRow = true)),
    },
  };
});

const bucket = vi.hoisted(() => ({
  resumeMultipartUpload: () => ({
    uploadPart: async (n: number) => {
      state.uploaded.push(n);
      return { partNumber: n, etag: `e${n}` };
    },
    complete: async () => ({ size: state.assembledSize }),
  }),
  delete: async (keys: string[]) => void state.deletedKeys.push(...keys),
}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ ctx: { waitUntil: () => {} }, env: { MEDIA: bucket } }) }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (name === "avatara_videos" && state.cookie ? { value: state.cookie } : undefined),
    set: () => {},
  }),
}));

import { completeVideoUpload, uploadVideoPart, VIDEO_PART_BYTES, VideoError } from "../src/lib/videos";

const SECRET = "segredo-de-teste";
const signed = (id: string) => `${id}.${crypto.createHmac("sha256", SECRET).update(`video:${id}`).digest("base64url")}`;
const SIZE = 2 * VIDEO_PART_BYTES + 100; // 3 partes

beforeEach(() => {
  vi.stubEnv("IP_HASH_SALT", SECRET);
  state.row = {
    id: "video1",
    creatorId: "c1",
    videoKey: "studio/c1/video1.webm",
    thumbKey: null,
    status: "uploading",
    uploadId: "up1",
    sizeBytes: SIZE,
  };
  state.cookie = signed("video1");
  state.assembledSize = SIZE;
  state.deletedRow = false;
  state.deletedKeys = [];
  state.uploaded = [];
});
afterEach(() => vi.unstubAllEnvs());

async function status(p: Promise<unknown>): Promise<number> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  return err instanceof VideoError ? err.status : 200;
}

describe("uploadVideoPart", () => {
  const body = () => Promise.resolve(new ArrayBuffer(10));

  it("aceita as partes que o tamanho declarado pede", async () => {
    await expect(uploadVideoPart("video1", 3, "10", body)).resolves.toEqual({ partNumber: 3, etag: "e3" });
    expect(state.uploaded).toEqual([3]);
  });

  it("recusa uma parte além das que o tamanho declarado pede, sem ler o corpo", async () => {
    const read = vi.fn(body);
    expect(await status(uploadVideoPart("video1", 4, "10", read))).toBe(400);
    expect(read).not.toHaveBeenCalled();
    expect(state.uploaded).toEqual([]);
  });

  it("sem Content-Length, 411 sem ler o corpo", async () => {
    const read = vi.fn(body);
    expect(await status(uploadVideoPart("video1", 1, null, read))).toBe(411);
    expect(await status(uploadVideoPart("video1", 1, "muito", read))).toBe(411);
    expect(read).not.toHaveBeenCalled();
  });

  it("Content-Length acima do teto da parte dá 413 sem ler o corpo", async () => {
    const read = vi.fn(body);
    expect(await status(uploadVideoPart("video1", 1, String(50 * 1024 * 1024), read))).toBe(413);
    expect(read).not.toHaveBeenCalled();
  });

  it("quem não é dono do vídeo não faz o corpo ser lido", async () => {
    state.cookie = "";
    const read = vi.fn(body);
    expect(await status(uploadVideoPart("video1", 1, "10", read))).toBe(404);
    expect(read).not.toHaveBeenCalled();
  });
});

describe("completeVideoUpload", () => {
  const parts = [1, 2, 3].map((n) => ({ partNumber: n, etag: `e${n}` }));

  it("com o tamanho declarado, o vídeo fica pronto", async () => {
    await completeVideoUpload("video1", parts);
    expect(state.row).toMatchObject({ status: "ready", uploadId: null, sizeBytes: SIZE });
    expect(state.deletedKeys).toEqual([]);
  });

  it("arquivo montado maior do que o declarado é apagado e o envio falha", async () => {
    state.assembledSize = SIZE + 1;
    expect(await status(completeVideoUpload("video1", parts))).toBe(413);
    expect(state.deletedKeys).toContain("studio/c1/video1.webm");
    expect(state.deletedRow).toBe(true);
    expect(state.row?.status).toBe("uploading");
  });

  it("recusa fechar com uma parte além das declaradas", async () => {
    expect(await status(completeVideoUpload("video1", [...parts, { partNumber: 4, etag: "e4" }]))).toBe(400);
  });
});
