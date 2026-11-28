import crypto from "node:crypto";

/** Id curto e aleatório (12 caracteres base64url) para pedidos, criadores e conversas. */
export function newId(): string {
  return crypto.randomBytes(9).toString("base64url");
}
