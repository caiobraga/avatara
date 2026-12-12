import { describe, expect, it, vi } from "vitest";

vi.mock("@/db", () => ({ db: {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const { hashPassword, normalizeEmail, passwordProblem, safeNext, validEmail, verifyPassword } = await import("../src/lib/auth");

describe("conta de criador", () => {
  it("guarda só o hash da senha, com sal, e confere a certa", async () => {
    const a = await hashPassword("minha senha boa", 1000);
    const b = await hashPassword("minha senha boa", 1000);
    expect(a).toMatch(/^pbkdf2-sha256\$1000\$[\w-]+\$[\w-]+$/);
    expect(a).not.toContain("minha senha boa");
    expect(a).not.toBe(b);
    expect(await verifyPassword("minha senha boa", a)).toBe(true);
    expect(await verifyPassword("minha senha bo", a)).toBe(false);
  });

  it("recusa um hash estranho ou com rodadas demais", async () => {
    expect(await verifyPassword("x", "texto-qualquer")).toBe(false);
    expect(await verifyPassword("x", "pbkdf2-sha256$999999999$abc$def")).toBe(false);
  });

  it("normaliza e confere o e-mail", () => {
    expect(normalizeEmail("  Caio@Exemplo.COM ")).toBe("caio@exemplo.com");
    expect(validEmail("caio@exemplo.com")).toBe(true);
    expect(validEmail("caio@exemplo")).toBe(false);
    expect(validEmail("sem arroba.com")).toBe(false);
  });

  it("pede uma senha razoável", () => {
    expect(passwordProblem("curta")).toMatch(/8 caracteres/);
    expect(passwordProblem("12345678")).toMatch(/fácil/);
    expect(passwordProblem("aaaaaaaaaa")).toMatch(/fácil/);
    expect(passwordProblem("caio@exemplo.com", "caio@exemplo.com")).toMatch(/e-mail/);
    expect(passwordProblem("uma frase longa e minha")).toBeNull();
  });

  it("só volta para endereços deste site", () => {
    expect(safeNext("/criador/novo")).toBe("/criador/novo");
    expect(safeNext("//evil.example")).toBe("/criador");
    expect(safeNext("/\\evil.example")).toBe("/criador");
    expect(safeNext("https://evil.example")).toBe("/criador");
    expect(safeNext(undefined)).toBe("/criador");
  });
});
