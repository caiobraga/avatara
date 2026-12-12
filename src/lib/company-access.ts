import crypto from "node:crypto";
import { safeEqual } from "./crypto";
import { companyAccessVersion } from "./company";
import { serverSecret } from "./guard";

/**
 * Link para abrir a área da empresa em outro navegador, sem senha:
 * `/empresa/entrar/<id>.<expira>.<hmac>`. O HMAC (segredo do servidor, rótulo
 * `company-link:`, diferente do cookie `company:`) cobre o id e a hora em que
 * expira, 24 h depois de criado. Não fica gravado em lugar nenhum: vale até
 * expirar, para quem tiver o link.
 */
export const ACCESS_LINK_TTL_SECONDS = 24 * 60 * 60;

function mac(secret: string, id: string, exp: number, version: number): string {
  return crypto.createHmac("sha256", secret).update(`company-link:${id}:${exp}:${version}`).digest("base64url");
}

/**
 * O token do link (puro: recebe o segredo e a hora). `version` é a versão do
 * acesso da empresa: "Desconectar os outros navegadores" a sobe e o link morre.
 */
export function signAccessToken(
  id: string,
  secret: string,
  now: Date = new Date(),
  version = 0,
): { token: string; expiresAt: Date } {
  const exp = Math.floor(now.getTime() / 1000) + ACCESS_LINK_TTL_SECONDS;
  return { token: `${id}.${exp}.${mac(secret, id, exp, version)}`, expiresAt: new Date(exp * 1000) };
}

/** O id da empresa no token, sem conferir nada (para ler a versão do acesso antes de conferir). */
export function accessTokenId(token: string): string | null {
  return /^([\w-]{6,40})\.\d{10}\.[\w-]{43}$/.exec(token)?.[1] ?? null;
}

/** O id da empresa, se o token for nosso e ainda valer; senão null. */
export function verifyAccessToken(token: string, secret: string, now: Date = new Date(), version = 0): string | null {
  const m = /^([\w-]{6,40})\.(\d{10})\.([\w-]{43})$/.exec(token);
  if (!m) return null;
  const [, id, expText, sig] = m;
  const exp = Number(expText);
  if (exp * 1000 <= now.getTime()) return null;
  // Um token com validade maior que 24 h não saiu daqui.
  if (exp - now.getTime() / 1000 > ACCESS_LINK_TTL_SECONDS + 60) return null;
  return safeEqual(sig, mac(secret, id, exp, version)) ? id : null;
}

/** Com o segredo do servidor e a versão do acesso atual; null sem segredo (produção sem IP_HASH_SALT). */
export async function createAccessToken(id: string): Promise<{ token: string; expiresAt: Date } | null> {
  const secret = serverSecret();
  const version = await companyAccessVersion(id);
  return secret && version !== null ? signAccessToken(id, secret, new Date(), version) : null;
}

export async function readAccessToken(token: string): Promise<string | null> {
  const secret = serverSecret();
  const id = accessTokenId(token);
  const version = id ? await companyAccessVersion(id) : null;
  return secret && version !== null ? verifyAccessToken(token, secret, new Date(), version) : null;
}
