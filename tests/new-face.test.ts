import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: () => ({ env: {} }) }));

import { canRefreshFace } from "../src/lib/consent";

describe("refazer o rosto", () => {
  it("só um avatar real, licenciado e ativo", () => {
    expect(canRefreshFace({ demo: false, consentStatus: "accepted", licenseActive: true })).toBe(true);
    expect(canRefreshFace({ demo: true, consentStatus: "accepted", licenseActive: true })).toBe(false);
    expect(canRefreshFace({ demo: false, consentStatus: "pending", licenseActive: false })).toBe(false);
    expect(canRefreshFace({ demo: false, consentStatus: "accepted", licenseActive: false })).toBe(false);
    expect(canRefreshFace({ demo: false, consentStatus: "revoked", licenseActive: false })).toBe(false);
  });
});
