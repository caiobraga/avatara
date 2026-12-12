import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { companies, companyProducts, orders, type Company, type Marketplace } from "@/db/schema";
import { currentAccountId } from "./auth";
import { companyIdForAccount, isAccountCompany } from "./ids";
import { safeEqual } from "./crypto";
import { serverSecret } from "./guard";
import { getBlob } from "./media";
import { myOrderIds } from "./visitor";

/** Só as empresas anteriores ao cadastro com senha usam o cookie e os links de acesso. */
const COMPANY_COOKIE = "avatara_empresa";

/**
 * Prova de dono: HMAC do id e da versão do acesso (o rótulo `company:` separa
 * este uso dos outros). Sem segredo, null.
 */
function companyToken(id: string, version: number): string | null {
  const secret = serverSecret();
  return secret ? crypto.createHmac("sha256", secret).update(`company:${id}:${version}`).digest("base64url") : null;
}

/** Só as empresas antigas podem usar o link e o cookie assinados. */
export async function companyAccessVersion(id: string): Promise<number | null> {
  if (isAccountCompany(id)) return null;
  const [row] = await db.select({ v: companies.accessVersion }).from(companies).where(eq(companies.id, id));
  return row ? row.v : null;
}

/** Uma sessão ativa usa apenas a própria empresa, mesmo num navegador compartilhado. */
export async function currentCompanyId(): Promise<string | null> {
  const accountId = await currentAccountId();
  if (accountId) {
    const [company] = await db.select({ id: companies.id }).from(companies).where(eq(companies.id, companyIdForAccount(accountId)));
    return company?.id ?? null;
  }

  const jar = await cookies();
  const entry = jar.get(COMPANY_COOKIE)?.value ?? "";
  if (!/^[\w-]{6,40}\.[\w-]{43}$/.test(entry)) return null;
  const dot = entry.indexOf(".");
  const id = entry.slice(0, dot);
  const version = await companyAccessVersion(id);
  if (version === null) return null;
  const expected = companyToken(id, version);
  return expected && safeEqual(entry.slice(dot + 1), expected) ? id : null;
}

/** A empresa deste navegador, ou null. */
export async function currentCompany(): Promise<Company | null> {
  const id = await currentCompanyId();
  if (!id) return null;
  const [row] = await db.select().from(companies).where(eq(companies.id, id));
  return row ?? null;
}

/** A empresa deste navegador; sem ela, manda para o cadastro (/empresa/nova). Para as páginas da área. */
export async function companyOrSignup(): Promise<Company> {
  const company = await currentCompany();
  if (!company) redirect("/empresa/nova");
  return company;
}

/** Só pode ser chamado de uma Server Action ou de um Route Handler. */
export async function rememberCompany(id: string): Promise<void> {
  const version = await companyAccessVersion(id);
  if (version === null) return;
  const token = companyToken(id, version);
  if (!token) return;
  const jar = await cookies();
  jar.set(COMPANY_COOKIE, `${id}.${token}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
}

/**
 * Desconecta todos os outros navegadores da empresa (e os links de acesso já
 * criados): sobe a versão do acesso e assina de novo o cookie deste navegador.
 * Só numa Server Action ou num Route Handler.
 */
export async function revokeOtherBrowsers(id: string): Promise<void> {
  await db
    .update(companies)
    .set({ accessVersion: sql`${companies.accessVersion} + 1`, updatedAt: new Date().toISOString() })
    .where(eq(companies.id, id));
  await rememberCompany(id);
}

/** Tira a empresa deste navegador (os outros navegadores continuam). Só numa Server Action ou num Route Handler. */
export async function forgetCompany(): Promise<void> {
  const jar = await cookies();
  jar.delete(COMPANY_COOKIE);
}

/** Valores para começar o formulário do pedido (vêm do catálogo ou de um pedido antigo). */
export interface OrderPrefill {
  sellerName?: string;
  marketplace?: Marketplace;
  productName?: string;
  productUrl?: string;
  /** Em reais, como o campo do formulário ("49,90"). */
  productPrice?: string;
  productDetails?: string;
  /** Há uma foto do produto guardada (o vídeo de corpo inteiro não pede outra). */
  hasProductImage?: boolean;
  /** De onde veio: vai num campo escondido do formulário, e o servidor confere de novo. */
  source?: { companyProductId: string } | { fromOrderId: string };
}

const reais = (cents: number | null) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : undefined);

/** Este navegador pode mexer no pedido? (fez o pedido neste navegador, ou o pedido é da empresa dele). */
export async function canManageOrder(order: { id: string; companyId: string | null }): Promise<boolean> {
  if (order.companyId) {
    if (order.companyId === (await currentCompanyId())) return true;
    if (isAccountCompany(order.companyId)) return false;
  }
  return (await myOrderIds()).includes(order.id);
}

/**
 * O começo do formulário do pedido: o nome da empresa e o marketplace padrão, e,
 * se pedido, um produto do catálogo da empresa ou um pedido antigo ("Pedir de
 * novo"). Só o que este navegador pode ver; o resto fica de fora sem erro.
 */
export async function orderPrefill(from: { companyProductId?: string; fromOrderId?: string }): Promise<OrderPrefill> {
  const company = await currentCompany();
  const base: OrderPrefill = {
    sellerName: company?.name,
    marketplace: company?.defaultMarketplace ?? undefined,
  };
  if (from.companyProductId && company) {
    const [p] = await db
      .select()
      .from(companyProducts)
      .where(
        and(
          eq(companyProducts.id, from.companyProductId),
          eq(companyProducts.companyId, company.id),
          eq(companyProducts.archived, false),
        ),
      );
    if (p) {
      return {
        ...base,
        marketplace: p.marketplace,
        productName: p.name,
        productUrl: p.url ?? undefined,
        productPrice: reais(p.priceCents),
        productDetails: p.details,
        hasProductImage: Boolean(p.imageKey),
        source: { companyProductId: p.id },
      };
    }
  }
  if (from.fromOrderId) {
    const [o] = await db.select().from(orders).where(eq(orders.id, from.fromOrderId));
    if (o && o.kind === "video" && (await canManageOrder(o))) {
      return {
        ...base,
        sellerName: o.sellerName,
        marketplace: o.marketplace,
        productName: o.productName,
        productUrl: o.productUrl ?? undefined,
        productPrice: reais(o.productPriceCents),
        productDetails: o.productDetails,
        hasProductImage: Boolean(o.productImageKey),
        source: { fromOrderId: o.id },
      };
    }
  }
  return base;
}

/**
 * A foto do produto guardada para um pedido novo (do catálogo ou do pedido
 * antigo), conferindo de novo que este navegador pode usá-la. Null se não houver.
 */
export async function storedProductImage(from: { companyProductId?: string; fromOrderId?: string }): Promise<Blob | null> {
  let key: string | null = null;
  if (from.companyProductId) {
    const company = await currentCompanyId();
    if (company) {
      const [p] = await db
        .select({ key: companyProducts.imageKey })
        .from(companyProducts)
        .where(
          and(
            eq(companyProducts.id, from.companyProductId),
            eq(companyProducts.companyId, company),
            eq(companyProducts.archived, false),
          ),
        );
      key = p?.key ?? null;
    }
  } else if (from.fromOrderId) {
    const [o] = await db.select().from(orders).where(eq(orders.id, from.fromOrderId));
    if (o && (await canManageOrder(o))) key = o.productImageKey;
  }
  return key ? getBlob(key) : null;
}
