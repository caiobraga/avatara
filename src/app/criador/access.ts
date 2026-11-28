import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { Creator } from "@/db/schema";
import { safeEqual } from "@/lib/crypto";
import { serverSecret } from "@/lib/guard";

/**
 * Quem pode mexer num avatar, sem login: ao cadastrar, o navegador recebe um
 * cookie httpOnly com o id do criador assinado (HMAC com o sal do servidor).
 * Só esse navegador aprova, recusa e muda a licença. Os avatares de
 * demonstração ficam abertos, para o júri testar o fluxo inteiro. Só no servidor.
 */
const CREATOR_COOKIE = "avatara_criador";
const MAX_CREATORS = 10;

/**
 * Prova de dono: HMAC do id com o segredo do servidor (o rótulo `creator:`
 * separa este uso do hash de IP). Sem segredo em produção, null: ninguém prova
 * ser dono de um avatar real, em vez de aceitar um segredo público.
 */
function creatorToken(id: string): string | null {
  const secret = serverSecret();
  return secret ? crypto.createHmac("sha256", secret).update(`creator:${id}`).digest("base64url") : null;
}

/** Pares "id.token" guardados neste navegador. */
async function storedCreators(): Promise<string[]> {
  const jar = await cookies();
  return (jar.get(CREATOR_COOKIE)?.value ?? "")
    .split(",")
    .filter((entry) => /^[\w-]{6,40}\.[\w-]{43}$/.test(entry));
}

/** Só pode ser chamado de uma Server Action ou de um Route Handler. */
export async function rememberCreator(id: string): Promise<void> {
  const token = creatorToken(id);
  if (!token) return;
  const jar = await cookies();
  const others = (await storedCreators()).filter((entry) => !entry.startsWith(`${id}.`));
  jar.set(CREATOR_COOKIE, [`${id}.${token}`, ...others].slice(0, MAX_CREATORS).join(","), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
}

/** Este navegador cadastrou o avatar (ou ele é de demonstração)? */
export async function canManageCreator(creator: Pick<Creator, "id" | "demo">): Promise<boolean> {
  if (creator.demo) return true;
  const entry = (await storedCreators()).find((e) => e.startsWith(`${creator.id}.`));
  if (!entry) return false;
  const expected = creatorToken(creator.id);
  return expected !== null && safeEqual(entry.slice(creator.id.length + 1), expected);
}
