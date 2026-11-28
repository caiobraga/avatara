import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Banco falso: a tabela usage vira um Map de contadores. */
const state = vi.hoisted(() => ({ counts: new Map<string, number>(), ip: "203.0.113.7" }));

vi.mock("@/db/schema", () => ({ usage: { key: { name: "key" }, count: { name: "count" } } }));
vi.mock("drizzle-orm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("drizzle-orm")>()),
  eq: (_col: unknown, value: string) => ({ key: value }),
}));
vi.mock("@/db", () => ({
  db: {
    insert: () => ({
      values: ({ key }: { key: string }) => ({
        onConflictDoUpdate: () => ({
          returning: async () => {
            const count = (state.counts.get(key) ?? 0) + 1;
            state.counts.set(key, count);
            return [{ key, count }];
          },
        }),
      }),
    }),
    update: () => ({
      set: () => ({
        where: async ({ key }: { key: string }) => {
          if (state.counts.has(key)) state.counts.set(key, Math.max((state.counts.get(key) ?? 0) - 1, 0));
        },
      }),
    }),
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "cf-connecting-ip": state.ip }) }));
vi.mock("@opennextjs/cloudflare", () => ({
  getCloudflareContext: () => {
    throw new Error("fora do Workers");
  },
}));

/** LIMITS é lido quando o módulo carrega: importa de novo depois de mudar o ambiente. */
async function loadGuard() {
  vi.resetModules();
  return import("../src/lib/guard");
}

describe("ipBucket", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:aaaa::1", "2001:0db8:0001:0002::/64"],
    ["2001:db8:1:2:bbbb:cccc:dddd:eeee", "2001:0db8:0001:0002::/64"],
    ["::ffff:1.2.3.4", "1.2.3.4"],
    ["fe80::1%eth0", "fe80:0000:0000:0000::/64"],
  ])("%s -> %s", async (ip, bucket) => {
    const { ipBucket } = await loadGuard();
    expect(ipBucket(ip)).toBe(bucket);
  });
});

describe("intEnv", () => {
  afterEach(() => vi.unstubAllEnvs());
  it.each(["", " ", "-1", "1.5", "abc"])("%j vale o padrão", async (raw) => {
    const { intEnv } = await import("../src/lib/env");
    vi.stubEnv("X_LIMIT", raw);
    expect(intEnv("X_LIMIT", 5)).toBe(5);
  });
  it("lê um inteiro válido", async () => {
    const { intEnv } = await import("../src/lib/env");
    vi.stubEnv("X_LIMIT", "7");
    expect(intEnv("X_LIMIT", 5)).toBe(7);
  });
});

describe("platformFeeBps", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("taxa acima de 100% volta ao padrão de 20%", async () => {
    const { platformFeeBps } = await import("../src/lib/money");
    vi.stubEnv("PLATFORM_FEE_BPS", "20000");
    expect(platformFeeBps()).toBe(2000);
  });
});

describe("takeQuota e refundQuota", () => {
  beforeEach(() => {
    state.counts.clear();
    state.ip = "203.0.113.7";
    vi.stubEnv("CHAT_PER_IP_DAILY", "60");
    vi.stubEnv("CHAT_DAILY_LIMIT", "2000");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("a 61ª pergunta do mesmo IP no dia é barrada", async () => {
    const { takeQuota, QuotaError } = await loadGuard();
    for (let i = 0; i < 60; i++) await takeQuota("chat");
    await expect(takeQuota("chat")).rejects.toBeInstanceOf(QuotaError);
    // Outro IP ainda pode.
    state.ip = "198.51.100.1";
    await expect(takeQuota("chat")).resolves.toBeUndefined();
  });

  it("a chamada barrada pelo IP não gasta o teto global", async () => {
    vi.stubEnv("CHAT_PER_IP_DAILY", "1");
    const { takeQuota } = await loadGuard();
    await takeQuota("chat");
    await expect(takeQuota("chat")).rejects.toThrow();
    const global = [...state.counts].find(([k]) => !k.includes(":ip:"));
    expect(global?.[1]).toBe(1);
  });

  it("ipKey null aplica só o teto global", async () => {
    vi.stubEnv("VIDEO_DAILY_LIMIT", "2");
    vi.stubEnv("VIDEO_PER_IP_DAILY", "1");
    const { takeQuota, QuotaError } = await loadGuard();
    await takeQuota("video", null);
    await takeQuota("video", null);
    await expect(takeQuota("video", null)).rejects.toBeInstanceOf(QuotaError);
    expect([...state.counts.keys()].some((k) => k.includes(":ip:"))).toBe(false);
  });

  it("refundQuota devolve a unidade do IP e a global, sem ficar abaixo de zero", async () => {
    vi.stubEnv("LIVE_PER_IP_DAILY", "1");
    const { refundQuota, takeQuota } = await loadGuard();
    await takeQuota("live");
    await refundQuota("live");
    await expect(takeQuota("live")).resolves.toBeUndefined();
    await refundQuota("live");
    await refundQuota("live");
    expect([...state.counts.values()].every((n) => n === 0)).toBe(true);
  });

  it("a recusa pelo teto global não muda o contador do IP", async () => {
    vi.stubEnv("VIDEO_DAILY_LIMIT", "2");
    vi.stubEnv("VIDEO_PER_IP_DAILY", "5");
    const { takeQuota, QuotaError } = await loadGuard();
    await takeQuota("video");
    await takeQuota("video", null); // o teto global fica cheio
    const ipKey = [...state.counts.keys()].find((k) => k.startsWith("video:ip:"));
    expect(ipKey).toBeDefined();
    await expect(takeQuota("video")).rejects.toBeInstanceOf(QuotaError);
    expect(state.counts.get(ipKey!)).toBe(1);
  });

  it("recusas pelo teto do IP não somam: depois de um refundQuota, a próxima passa", async () => {
    vi.stubEnv("LIVE_PER_IP_DAILY", "1");
    const { refundQuota, takeQuota, QuotaError } = await loadGuard();
    await takeQuota("live");
    await expect(takeQuota("live")).rejects.toBeInstanceOf(QuotaError);
    await expect(takeQuota("live")).rejects.toBeInstanceOf(QuotaError);
    await refundQuota("live");
    await expect(takeQuota("live")).resolves.toBeUndefined();
  });

  it("sem o binding do limitador de rajada, deixa passar", async () => {
    const { withinBurstLimit } = await loadGuard();
    await expect(withinBurstLimit("chat:x")).resolves.toBe(true);
  });
});
