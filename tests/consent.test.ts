import { describe, expect, it } from "vitest";
import {
  checkConsentTranscript,
  consentStatement,
  hashConsentToken,
  missingMessage,
  newConsentCode,
  newConsentToken,
  spokenDigits,
} from "../src/lib/consent-check";

describe("código do consentimento", () => {
  it("tem 6 dígitos, sem o mesmo dígito duas vezes seguidas", () => {
    for (let i = 0; i < 200; i++) {
      const code = newConsentCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(/(\d)\1/.test(code)).toBe(false);
    }
  });

  it("o token fica só na URL: o banco guarda o hash", () => {
    const { token, hash } = newConsentToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(hash).toBe(hashConsentToken(token));
    expect(hash).not.toContain(token);
  });

  it("o texto traz o nome e o código dígito por dígito", () => {
    expect(consentStatement("Luana Souza", "481927")).toContain("Eu, Luana Souza, autorizo o Avatara");
    expect(consentStatement("Luana Souza", "481927")).toContain("4 8 1 9 2 7");
  });
});

describe("spokenDigits", () => {
  it("junta números escritos e falados, com ou sem separador", () => {
    expect(spokenDigits("quatro 8-1, nove dois sete")).toBe("481927");
    expect(spokenDigits("481 927")).toBe("481927");
    expect(spokenDigits("três meia zero")).toBe("360");
  });
});

describe("checkConsentTranscript", () => {
  const name = "Luana Souza Lima";
  const code = "481927";

  it("aceita a leitura certa, mesmo com pontuação e acentos diferentes", () => {
    const t = "Eu, Luana Souza Lima, autorizo o Avatara a usar o meu rosto e uma voz sintetica para criar o meu avatar de IA. O meu código é 4, 8, 1, 9, 2, 7.";
    expect(checkConsentTranscript(t, name, code)).toEqual({ ok: true, missing: [] });
  });

  it("aceita o código por extenso e um erro de letra no nome", () => {
    const t = "eu luanna souza autorizo o avatara a usar meu rosto. meu código é quatro oito um nove dois sete";
    expect(checkConsentTranscript(t, name, code).ok).toBe(true);
  });

  it("recusa outro código (um vídeo antigo reaproveitado)", () => {
    const t = "Eu, Luana Souza Lima, autorizo o Avatara. O meu código é 1 2 3 4 5 6.";
    expect(checkConsentTranscript(t, name, code)).toEqual({ ok: false, missing: ["code"] });
  });

  it("recusa sem o nome e sem a autorização", () => {
    const t = "Oi gente, tudo bem? 4 8 1 9 2 7";
    expect(checkConsentTranscript(t, name, code)).toEqual({ ok: false, missing: ["name", "authorization"] });
  });

  it("recusa uma transcrição vazia", () => {
    expect(checkConsentTranscript("", name, code).missing).toEqual(["name", "authorization", "code"]);
  });

  it("explica o que faltou", () => {
    expect(missingMessage(["code"])).toContain("o código");
    expect(missingMessage(["name", "code"])).toContain("o seu nome e o código");
  });
});
