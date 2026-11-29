import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { Creator } from "@/db/schema";

/**
 * Quem pode mexer num avatar, sem login: ao cadastrar, o navegador recebe um
 * cookie httpOnly com o id do criador assinado (HMAC com o sal do servidor).
 * Só esse navegador aprova, recusa e muda a licença. Os avatares de
 * demonstração ficam abertos, para o júri testar o fluxo inteiro. Só no servidor.
 */
const CREATOR_COOKIE = "avatara_criador";
const MAX_CREATORS = 10;

function creatorToken(id: string): string {
  const salt = process.env.IP_HASH_SALT || "avatara-dev-salt";
  return crypto.createHmac("sha256", salt).update(`creator:${id}`).digest("base64url");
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
  const jar = await cookies();
  const others = (await storedCreators()).filter((entry) => !entry.startsWith(`${id}.`));
  jar.set(CREATOR_COOKIE, [`${id}.${creatorToken(id)}`, ...others].slice(0, MAX_CREATORS).join(","), {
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
  const given = Buffer.from(entry.slice(creator.id.length + 1));
  const expected = Buffer.from(creatorToken(creator.id));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
