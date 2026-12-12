import { describe, expect, it } from "vitest";
import {
  companyFieldErrors,
  firstStepWithError,
  formText,
  SIGNUP_STEPS,
  signupStepErrors,
  tidyCnpjField,
  tidyPhoneField,
} from "../src/lib/company-format";

/** O cadastro em etapas da empresa (lib/company-format.ts): sem banco, roda também no navegador. */

const form = (v: Record<string, string>) => (k: string) => (v[k] ?? "").trim();

describe("cadastro da empresa em etapas", () => {
  it("cada etapa confere só os campos dela", () => {
    const get = form({ name: "", document: "123", contactEmail: "x", contactPhone: "1" });
    expect(Object.keys(signupStepErrors(0, get)).sort()).toEqual(["document", "name"]);
    expect(Object.keys(signupStepErrors(1, get)).sort()).toEqual(["contactEmail", "contactPhone"]);
    expect(signupStepErrors(2, get)).toEqual({});
    expect(signupStepErrors(9, get)).toEqual({});
  });

  it("só o nome é obrigatório", () => {
    expect(companyFieldErrors(form({ name: "Loja da Bia" }))).toEqual({});
    expect(companyFieldErrors(form({ name: "  B  " })).name).toBeDefined();
    expect(companyFieldErrors(form({ name: "x".repeat(81) })).name).toBe("Use até 80 caracteres.");
  });

  it("um erro do servidor leva à primeira etapa com erro", () => {
    expect(firstStepWithError(undefined)).toBeNull();
    expect(firstStepWithError({})).toBeNull();
    expect(firstStepWithError({ logo: "x" })).toBe(2);
    expect(firstStepWithError({ contactPhone: "x", logo: "x" })).toBe(1);
    expect(firstStepWithError({ defaultMarketplace: "x", contactEmail: "x" })).toBe(0);
  });

  it("toda etapa tem rótulo e campos, e os campos não se repetem", () => {
    const all = SIGNUP_STEPS.flatMap((s) => s.fields);
    expect(new Set(all).size).toBe(all.length);
    expect(SIGNUP_STEPS.map((s) => s.label)).toEqual(["Empresa", "Contato", "Logo"]);
  });

  it("CNPJ e telefone ganham a pontuação ao sair do campo só quando valem", () => {
    expect(tidyCnpjField("11222333000181")).toBe("11.222.333/0001-81");
    expect(tidyCnpjField("1122")).toBe("1122");
    expect(tidyCnpjField("")).toBe("");
    expect(tidyPhoneField("11988887777")).toBe("(11) 98888-7777");
    expect(tidyPhoneField("+55 11 3333-4444")).toBe("(11) 3333-4444");
    expect(tidyPhoneField("123")).toBe("123");
  });

  it("formText apara o texto e transforma arquivo em vazio", () => {
    const fd = new FormData();
    fd.set("name", "  Loja  ");
    fd.set("logo", new Blob(["x"]));
    const get = formText(fd);
    expect(get("name")).toBe("Loja");
    expect(get("logo")).toBe("");
    expect(get("nada")).toBe("");
  });
});
