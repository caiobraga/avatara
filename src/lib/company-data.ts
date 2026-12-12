/**
 * Leituras e escritas da área da empresa no D1. Toda função recebe o id da
 * empresa e filtra por ele: quem chama (as actions de app/empresa) já conferiu
 * o acesso com currentCompanyId(). Só no servidor.
 */

import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { companies, companyProducts, creators, orders, type Company, type CompanyProduct } from "@/db/schema";
import type { CompanyInput, ProductInput } from "./company-rules";
import { companyIdForAccount } from "./ids";
import { creatorProviders, PROVIDERS } from "./providers";

/** Uma linha da lista de pedidos da empresa: só as colunas que a tela usa (sem o QR do Pix). */
export async function companyOrders(companyId: string) {
  return db
    .select({
      id: orders.id,
      kind: orders.kind,
      status: orders.status,
      statusReason: orders.statusReason,
      productName: orders.productName,
      provider: orders.provider,
      amountCents: orders.amountCents,
      paidAt: orders.paidAt,
      createdAt: orders.createdAt,
      creatorId: orders.creatorId,
      creatorName: creators.name,
      creatorImageUrl: creators.imageUrl,
    })
    .from(orders)
    .innerJoin(creators, eq(orders.creatorId, creators.id))
    .where(eq(orders.companyId, companyId))
    .orderBy(desc(orders.createdAt));
}
export type CompanyOrderRow = Awaited<ReturnType<typeof companyOrders>>[number];

/** A chave primária impede que dois envios criem duas empresas ou sobrescrevam o perfil. */
export async function createCompany(accountId: string, input: CompanyInput): Promise<string | null> {
  const [created] = await db
    .insert(companies)
    .values({ ...input, id: companyIdForAccount(accountId) })
    .onConflictDoNothing({ target: companies.id })
    .returning({ id: companies.id });
  return created?.id ?? null;
}

/** Muda os dados; `logoUrl` só quando vier (undefined deixa como está, null tira). */
export async function updateCompany(id: string, input: CompanyInput & { logoUrl?: string | null }): Promise<void> {
  await db
    .update(companies)
    .set({ ...input, updatedAt: sql`(CURRENT_TIMESTAMP)` })
    .where(eq(companies.id, id));
}

export async function getCompany(id: string): Promise<Company | null> {
  const [row] = await db.select().from(companies).where(eq(companies.id, id));
  return row ?? null;
}

// ---------- pedidos deste navegador ----------

/** Quantos dos pedidos deste navegador ainda não têm empresa. */
export async function unclaimedOrderCount(ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(orders)
    .where(and(inArray(orders.id, ids), isNull(orders.companyId)));
  return Number(row?.n ?? 0);
}

/** Liga à empresa os pedidos deste navegador sem empresa; os de outra empresa ficam como estão. */
export async function claimOrders(companyId: string, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await db
    .update(orders)
    .set({ companyId })
    .where(and(inArray(orders.id, ids), isNull(orders.companyId)))
    .returning({ id: orders.id });
  return rows.length;
}

// ---------- catálogo ----------

export async function listCompanyProducts(companyId: string, opts: { archived: boolean }): Promise<CompanyProduct[]> {
  return db
    .select()
    .from(companyProducts)
    .where(
      opts.archived
        ? eq(companyProducts.companyId, companyId)
        : and(eq(companyProducts.companyId, companyId), eq(companyProducts.archived, false)),
    )
    .orderBy(companyProducts.archived, desc(companyProducts.updatedAt));
}

export async function getCompanyProduct(companyId: string, id: string): Promise<CompanyProduct | null> {
  const [row] = await db
    .select()
    .from(companyProducts)
    .where(and(eq(companyProducts.id, id), eq(companyProducts.companyId, companyId)));
  return row ?? null;
}

export async function activeProductCount(companyId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(companyProducts)
    .where(and(eq(companyProducts.companyId, companyId), eq(companyProducts.archived, false)));
  return Number(row?.n ?? 0);
}

export async function createCompanyProduct(
  companyId: string,
  id: string,
  input: ProductInput & { imageKey: string | null },
): Promise<void> {
  await db.insert(companyProducts).values({ id, companyId, ...input });
}

/** Muda o produto da empresa; `imageKey` só quando vier (undefined deixa, null tira). */
export async function updateCompanyProduct(
  companyId: string,
  id: string,
  input: Partial<ProductInput> & { imageKey?: string | null; archived?: boolean },
): Promise<boolean> {
  const rows = await db
    .update(companyProducts)
    .set({ ...input, updatedAt: sql`(CURRENT_TIMESTAMP)` })
    .where(and(eq(companyProducts.id, id), eq(companyProducts.companyId, companyId)))
    .returning({ id: companyProducts.id });
  return rows.length > 0;
}

// ---------- avatares para o pedido ----------

/** Os avatares da vitrine (licença ativa, não revogada), para escolher com quem pedir o vídeo. */
export async function orderableCreators() {
  const rows = await db
    .select({
      id: creators.id,
      name: creators.name,
      handle: creators.handle,
      imageUrl: creators.imageUrl,
      niches: creators.niches,
      avatarProviders: creators.avatarProviders,
    })
    .from(creators)
    .where(and(eq(creators.licenseActive, true), ne(creators.consentStatus, "revoked")))
    .orderBy(desc(creators.demo), creators.name);
  return rows.map((c) => ({
    ...c,
    providers: creatorProviders(c).map((p) => PROVIDERS[p].label),
  }));
}
