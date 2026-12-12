import crypto from "node:crypto";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { creators, type Creator } from "@/db/schema";
import { accountCreatorIds, currentAccountId } from "@/lib/auth";
import { safeEqual } from "@/lib/crypto";
import { serverSecret } from "@/lib/guard";

/**
 * Quem pode mexer num avatar. Com conta (creators.accountId, lib/auth.ts): só
 * quem entrou nessa conta, em qualquer aparelho; "Sair" tira o acesso na hora.
 * Avatar antigo, sem conta: o navegador que o cadastrou, por um cookie httpOnly
 * com o id assinado (HMAC com o sal do servidor), até a pessoa criar a conta ou
 * entrar nela, quando o avatar passa para a conta. Os avatares de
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

/** Quem está aqui cuida deste avatar (ou ele é de demonstração)? */
export async function canManageCreator(
  creator: Pick<Creator, "id" | "demo"> & { accountId?: string | null },
): Promise<boolean> {
  if (creator.demo) return true;
  // Um recorte do criador (o de um pedido) pode vir sem a conta: lê do banco.
  const accountId =
    creator.accountId !== undefined
      ? creator.accountId
      : ((await db.select({ a: creators.accountId }).from(creators).where(eq(creators.id, creator.id)))[0]?.a ?? null);
  if (accountId) return accountId === (await currentAccountId());
  return cookieOwns(creator.id);
}

/** O cookie antigo deste navegador prova que ele cadastrou o avatar? */
async function cookieOwns(id: string): Promise<boolean> {
  const creator = { id };
  const entry = (await storedCreators()).find((e) => e.startsWith(`${creator.id}.`));
  if (!entry) return false;
  const expected = creatorToken(creator.id);
  return expected !== null && safeEqual(entry.slice(creator.id.length + 1), expected);
}

/**
 * Os avatares de quem está aqui: os da conta em que entrou e os do cookie
 * antigo ainda sem conta (sem os de demonstração).
 */
export async function myCreatorIds(): Promise<string[]> {
  const accountId = await currentAccountId();
  const [mine, browser] = await Promise.all([
    accountId ? accountCreatorIds(accountId) : Promise.resolve([] as string[]),
    browserCreatorIds(),
  ]);
  const unclaimed = browser.length
    ? (await Promise.all(browser.map(async (id) => ((await canManageCreator({ id, demo: false })) ? id : null)))).filter(
        (id): id is string => id !== null,
      )
    : [];
  return [...new Set([...mine, ...unclaimed])];
}

/** Os ids no cookie antigo deste navegador, só os de assinatura válida. */
export async function browserCreatorIds(): Promise<string[]> {
  return (await storedCreators()).flatMap((entry) => {
    const dot = entry.indexOf(".");
    const id = entry.slice(0, dot);
    const expected = creatorToken(id);
    return expected !== null && safeEqual(entry.slice(dot + 1), expected) ? [id] : [];
  });
}
