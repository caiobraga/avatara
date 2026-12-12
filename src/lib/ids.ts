import crypto from "node:crypto";

/**
 * Uma empresa por conta. A chave deriva do id estável da conta, nunca do
 * e-mail de contato. O prefixo e o tamanho distinguem os ids antigos (12).
 * O hash evita publicar o id da conta na URL do logo.
 */
export function companyIdForAccount(accountId: string): string {
  return "acct_" + crypto.createHash("sha256").update(accountId).digest("base64url").slice(0, 24);
}

export function isAccountCompany(id: string): boolean {
  return /^acct_[\w-]{24}$/.test(id);
}

/** Id curto e aleatório (12 caracteres base64url) para pedidos, criadores e conversas. */
export function newId(): string {
  return crypto.randomBytes(9).toString("base64url");
}
