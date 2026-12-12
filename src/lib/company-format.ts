/**
 * Partes puras dos dados da empresa que servem também no navegador: CNPJ,
 * e-mail, telefone, link, a leitura do FormData e os erros de cada campo do
 * cadastro. Não importa o banco (só tipos), para que os formulários de cliente
 * confiram os campos antes de enviar sem levar o Drizzle junto.
 * lib/company-rules.ts reexporta tudo daqui.
 */

import type { Marketplace } from "@/db/schema";

/** As lojas que a empresa escolhe nos formulários, na ordem da lista. */
export const MARKETPLACE_CHOICES: Record<Marketplace, string> = {
  tiktok_shop: "TikTok Shop",
  shopee: "Shopee",
  mercado_livre: "Mercado Livre",
  amazon: "Amazon",
  outro: "Outra loja",
};

// ---------- CNPJ ----------

/**
 * Tira pontuação e espaços e passa para maiúsculas. Aceita o CNPJ numérico e o
 * alfanumérico (Receita Federal, desde julho de 2026): 12 letras ou dígitos e 2
 * dígitos verificadores.
 */
export function normalizeCnpj(input: string): string {
  return input.replace(/[\s./-]/g, "").toUpperCase();
}

/** Dígitos verificadores do CNPJ (módulo 11); cada caractere vale o código ASCII menos 48. */
export function isValidCnpj(input: string): boolean {
  const v = normalizeCnpj(input);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(v)) return false;
  if (/^(\d)\1{13}$/.test(v)) return false;
  const values = [...v].map((c) => c.charCodeAt(0) - 48);
  const digit = (len: number) => {
    let sum = 0;
    let weight = len - 7; // 5 para o primeiro dígito, 6 para o segundo; depois de 2 volta a 9
    for (let i = 0; i < len; i++) {
      sum += values[i] * weight;
      weight = weight === 2 ? 9 : weight - 1;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return digit(12) === values[12] && digit(13) === values[13];
}

/** "11222333000181" -> "11.222.333/0001-81" (vale para o alfanumérico também). */
export function formatCnpj(v: string): string {
  const n = normalizeCnpj(v);
  if (n.length !== 14) return v;
  return `${n.slice(0, 2)}.${n.slice(2, 5)}.${n.slice(5, 8)}/${n.slice(8, 12)}-${n.slice(12)}`;
}

// ---------- contato ----------

/** E-mail em minúsculas, ou null se não parecer um e-mail. */
export function normalizeEmail(input: string): string | null {
  const v = input.trim().toLowerCase();
  if (v.length > 254) return null;
  return /^[^\s@<>()[\]\\,;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v) ? v : null;
}

/**
 * Telefone do Brasil com DDD: devolve "+55" e os dígitos, ou null. Aceita
 * "(11) 98888-7777", "11 3333-4444" e "+55 11 98888-7777". Celular tem 9
 * dígitos e começa com 9; fixo tem 8 e começa de 2 a 5.
 */
export function normalizePhone(input: string): string | null {
  let d = input.replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  if (!/^[1-9][1-9]/.test(d)) return null;
  const local = d.slice(2);
  if (local.length === 9 ? local[0] !== "9" : !/^[2-5]/.test(local)) return null;
  return `+55${d}`;
}

/** "+5511988887777" -> "(11) 98888-7777". */
export function formatPhone(v: string | null): string {
  const d = (v ?? "").replace(/^\+55/, "").replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return v ?? "";
}

/** Link de produto: só https, sem espaços; null se vazio, "invalid" se não servir. */
export function parseHttpsUrl(input: string): string | null | "invalid" {
  const v = input.trim();
  if (!v) return null;
  if (/\s/.test(v)) return "invalid";
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || !u.hostname.includes(".")) return "invalid";
    return u.href.length <= 500 ? u.href : "invalid";
  } catch {
    return "invalid";
  }
}

// ---------- formulários ----------

/** Lê um campo de texto do formulário, já aparado. */
export type Get = (name: string) => string;

/** Lê um FormData como texto aparado (arquivos viram ""). */
export function formText(form: FormData): Get {
  return (k) => {
    const v = form.get(k);
    return typeof v === "string" ? v.trim() : "";
  };
}

/** O nome da empresa com os espaços em sequência juntados. */
export const companyName = (get: Get) => get("name").replace(/\s+/g, " ");

/**
 * Os erros dos campos de texto da empresa (nome, CNPJ, e-mail e telefone), pelo
 * `name` do input. Só o nome é obrigatório. A loja padrão é conferida no servidor
 * (lib/company-rules.ts), porque vem de uma lista fechada.
 */
export function companyFieldErrors(get: Get): Record<string, string> {
  const fields: Record<string, string> = {};
  const name = companyName(get);
  if (name.length < 2) fields.name = "Diga o nome da empresa ou da loja.";
  else if (name.length > 80) fields.name = "Use até 80 caracteres.";

  const doc = get("document");
  if (doc && !isValidCnpj(doc)) fields.document = "CNPJ inválido: confira os números.";

  const email = get("contactEmail");
  if (email && !normalizeEmail(email)) fields.contactEmail = "E-mail inválido.";

  const phone = get("contactPhone");
  if (phone && !normalizePhone(phone)) fields.contactPhone = "Telefone inválido: use DDD e número, ex.: (11) 98888-7777.";
  return fields;
}

// ---------- cadastro em etapas ----------

/** As etapas do cadastro da empresa (/empresa/nova) e os campos de cada uma. */
export const SIGNUP_STEPS = [
  { label: "Empresa", fields: ["name", "document", "defaultMarketplace"] },
  { label: "Contato", fields: ["contactEmail", "contactPhone"] },
  { label: "Logo", fields: ["logo"] },
] as const;

/** Os erros só dos campos de uma etapa (para conferir antes de passar à próxima). */
export function signupStepErrors(step: number, get: Get): Record<string, string> {
  const names: readonly string[] = SIGNUP_STEPS[step]?.fields ?? [];
  const all = companyFieldErrors(get);
  return Object.fromEntries(Object.entries(all).filter(([k]) => names.includes(k)));
}

/** A primeira etapa com algum campo errado (o servidor devolve os erros de todas); null se nenhuma. */
export function firstStepWithError(fields: Record<string, string> | undefined): number | null {
  if (!fields) return null;
  const i = SIGNUP_STEPS.findIndex((s) => s.fields.some((f) => f in fields));
  return i < 0 ? null : i;
}

/** O valor do campo de CNPJ depois de sair dele: formatado se for válido, igual se não. */
export function tidyCnpjField(v: string): string {
  return v.trim() && isValidCnpj(v) ? formatCnpj(v) : v;
}

/** O valor do campo de telefone depois de sair dele: "(11) 98888-7777" se for válido. */
export function tidyPhoneField(v: string): string {
  const n = v.trim() ? normalizePhone(v) : null;
  return n ? formatPhone(n) : v;
}
