"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { appUrl } from "@/lib/market";
import { createAccessToken, readAccessToken } from "@/lib/company-access";
import { currentCompanyId, forgetCompany, rememberCompany, revokeOtherBrowsers } from "@/lib/company";
import {
  activeProductCount,
  claimOrders,
  createCompany,
  createCompanyProduct,
  getCompany,
  getCompanyProduct,
  updateCompany,
  updateCompanyProduct,
} from "@/lib/company-data";
import {
  checkImage,
  formText,
  LOGO_MAX_BYTES,
  MAX_ACTIVE_PRODUCTS,
  parseCompanyInput,
  parseProductInput,
  pickedFile,
  PRODUCT_PHOTO_MAX_BYTES,
  type CompanyFormState,
} from "@/lib/company-rules";
import { currentAccountId } from "@/lib/auth";
import { newId } from "@/lib/ids";
import { deleteBlobs, keyFromPublicUrl, publicUrl, putBlob } from "@/lib/media";
import { myOrderIds } from "@/lib/visitor";

/**
 * Actions da área da empresa. Toda action confere o acesso à empresa
 * (currentCompanyId) e só mexe em linhas dela (lib/company-data.ts filtra pelo id).
 */

const NO_COMPANY_TEXT = "Este navegador não está em nenhuma empresa. Recarregue a página.";
const NO_COMPANY: CompanyFormState = { error: NO_COMPANY_TEXT };
const FIX_FIELDS = "Confira os campos marcados.";

function fail(event: string, err: unknown, message: string): CompanyFormState {
  console.error(JSON.stringify({ event, error: String(err) }));
  return { error: message };
}

/** Revalida as páginas da área (o painel mostra pedidos, produtos e dados). */
function refreshArea(): void {
  revalidatePath("/empresa", "layout");
}

// ---------- empresa ----------

/** Guarda o logo já conferido no R2; devolve a chave e a URL pública, ou null sem armazenamento. */
async function storeLogo(companyId: string, file: Blob, type: string, ext: string): Promise<{ key: string; url: string } | null> {
  const key = `companies/${companyId}-${newId()}.${ext}`;
  const url = publicUrl(key);
  if (!url || !(await putBlob(key, file, type))) return null;
  return { key, url };
}

/**
 * Vincula a empresa à conta da sessão e abre o painel.
 * O logo é opcional: se não der para guardá-lo, a
 * empresa é criada assim mesmo e o painel avisa (?logo=0).
 */
export async function createCompanyAction(_prev: CompanyFormState, form: FormData): Promise<CompanyFormState> {
  const accountId = await currentAccountId();
  if (!accountId) redirect("/entrar?next=/empresa/nova");
  const parsed = parseCompanyInput(formText(form));
  const file = pickedFile(form.get("logo"));
  const image = file ? await checkImage(file, LOGO_MAX_BYTES) : null;
  const fields = parsed.ok ? {} : { ...parsed.fields };
  if (image && !image.ok) fields.logo = image.error;
  if (!parsed.ok || Object.keys(fields).length) return { error: FIX_FIELDS, fields };
  let id: string | null;
  try {
    id = await createCompany(accountId, parsed.value);
  } catch (err) {
    return fail("company.create_failed", err, "Não deu para criar a empresa agora. Tente de novo.");
  }
  if (!id) redirect("/empresa");

  let logoSaved = true;
  if (file && image?.ok) {
    let stored: { key: string; url: string } | null = null;
    try {
      stored = await storeLogo(id, file, image.type, image.ext);
      if (!stored) throw new Error("sem armazenamento");
      await updateCompany(id, { ...parsed.value, logoUrl: stored.url });
    } catch (err) {
      if (stored) await deleteBlobs([stored.key]);
      console.error(JSON.stringify({ event: "company.create_logo_failed", error: String(err) }));
      logoSaved = false;
    }
  }
  refreshArea();
  redirect(logoSaved ? "/empresa?bemvindo=1" : "/empresa?bemvindo=1&logo=0");
}

export async function updateCompanyAction(_prev: CompanyFormState, form: FormData): Promise<CompanyFormState> {
  const companyId = await currentCompanyId();
  if (!companyId) return NO_COMPANY;
  const company = await getCompany(companyId);
  if (!company) return NO_COMPANY;
  const parsed = parseCompanyInput(formText(form));
  const file = pickedFile(form.get("logo"));
  const removeLogo = form.get("removeLogo") === "1";
  const fields = parsed.ok ? {} : { ...parsed.fields };
  const image = file ? await checkImage(file, LOGO_MAX_BYTES) : null;
  if (image && !image.ok) fields.logo = image.error;
  if (!parsed.ok || Object.keys(fields).length) return { error: FIX_FIELDS, fields };

  let logoUrl: string | null | undefined;
  let newKey: string | null = null;
  try {
    if (file && image?.ok) {
      const stored = await storeLogo(companyId, file, image.type, image.ext);
      if (!stored) {
        return { error: "Não dá para guardar imagens agora. Salve sem o logo e tente mais tarde.", fields: { logo: "Sem armazenamento." } };
      }
      newKey = stored.key;
      logoUrl = stored.url;
    } else if (removeLogo) {
      logoUrl = null;
    }
    await updateCompany(companyId, { ...parsed.value, logoUrl });
  } catch (err) {
    if (newKey) await deleteBlobs([newKey]);
    return fail("company.update_failed", err, "Não deu para salvar agora. Tente de novo.");
  }
  // O logo antigo sai do R2 só depois que o novo (ou nenhum) ficou gravado.
  if (logoUrl !== undefined) await deleteBlobs([keyFromPublicUrl(company.logoUrl)]);
  refreshArea();
  return { ok: "Dados salvos." };
}

/** Traz para a empresa os pedidos de "Meus pedidos" deste navegador que ainda não têm empresa. */
export async function claimBrowserOrdersAction(): Promise<CompanyFormState> {
  const companyId = await currentCompanyId();
  if (!companyId) return NO_COMPANY;
  try {
    const n = await claimOrders(companyId, await myOrderIds());
    refreshArea();
    return { ok: n === 1 ? "1 pedido trazido." : `${n} pedidos trazidos.` };
  } catch (err) {
    return fail("company.claim_failed", err, "Não deu para trazer os pedidos agora. Tente de novo.");
  }
}

// ---------- acesso ----------

export type AccessLinkState = { error?: string; link?: string; expiresAt?: string } | null;

/** Cria o link de 24 h para abrir a área em outro navegador. */
export async function createAccessLinkAction(): Promise<AccessLinkState> {
  const companyId = await currentCompanyId();
  if (!companyId) return { error: NO_COMPANY_TEXT };
  const signed = await createAccessToken(companyId);
  if (!signed) return { error: "Não deu para criar o link agora." };
  return { link: `${appUrl()}/empresa/entrar/${signed.token}`, expiresAt: signed.expiresAt.toISOString() };
}

/** Entra com o link (a página de /empresa/entrar pede a confirmação antes). */
export async function enterWithLinkAction(token: string): Promise<CompanyFormState> {
  if (await currentAccountId()) return { error: "Saia da sua conta antes de abrir o link de outra empresa." };
  const id = await readAccessToken(token);
  if (!id || !(await getCompany(id))) return { error: "Este link expirou ou não vale. Peça um novo." };
  await rememberCompany(id);
  refreshArea();
  redirect("/empresa");
}

/** Desconecta os outros navegadores e os links de acesso já criados; este navegador continua. */
export async function revokeOtherBrowsersAction(): Promise<CompanyFormState> {
  const companyId = await currentCompanyId();
  if (!companyId) return { error: "Abra a área da empresa de novo." };
  if (await currentAccountId()) return { error: "Use a página da sua conta para sair dos outros aparelhos." };
  await revokeOtherBrowsers(companyId);
  refreshArea();
  return { ok: "Pronto: só este navegador continua na área da empresa. Os links de acesso antigos não valem mais." };
}

/** Sai da empresa só neste navegador. */
export async function signOutAction(): Promise<CompanyFormState> {
  if (await currentAccountId()) redirect("/conta");
  await forgetCompany();
  refreshArea();
  redirect("/entrar?next=/empresa/nova&saiu=1");
}

// ---------- catálogo ----------

/** Guarda a foto do produto; devolve a chave, ou o erro do campo. */
async function storeProductPhoto(productId: string, file: Blob): Promise<{ key: string } | { error: string }> {
  const image = await checkImage(file, PRODUCT_PHOTO_MAX_BYTES);
  if (!image.ok) return { error: image.error };
  const key = `company-products/${productId}-${newId()}.${image.ext}`;
  return (await putBlob(key, file, image.type)) ? { key } : { error: "Não dá para guardar fotos agora. Salve sem a foto." };
}

export async function createProductAction(_prev: CompanyFormState, form: FormData): Promise<CompanyFormState> {
  const companyId = await currentCompanyId();
  if (!companyId) return NO_COMPANY;
  const parsed = parseProductInput(formText(form));
  if (!parsed.ok) return { error: FIX_FIELDS, fields: parsed.fields };
  if ((await activeProductCount(companyId)) >= MAX_ACTIVE_PRODUCTS) {
    return { error: `O catálogo chegou a ${MAX_ACTIVE_PRODUCTS} produtos ativos. Arquive algum para criar outro.` };
  }
  const id = newId();
  const file = pickedFile(form.get("image"));
  let imageKey: string | null = null;
  if (file) {
    const stored = await storeProductPhoto(id, file);
    if ("error" in stored) return { error: FIX_FIELDS, fields: { image: stored.error } };
    imageKey = stored.key;
  }
  try {
    await createCompanyProduct(companyId, id, { ...parsed.value, imageKey });
  } catch (err) {
    await deleteBlobs([imageKey]);
    return fail("company.product_create_failed", err, "Não deu para salvar o produto agora. Tente de novo.");
  }
  refreshArea();
  redirect(`/empresa/produtos/${id}?salvo=1`);
}

export async function updateProductAction(_prev: CompanyFormState, form: FormData): Promise<CompanyFormState> {
  const companyId = await currentCompanyId();
  if (!companyId) return NO_COMPANY;
  const product = await getCompanyProduct(companyId, formText(form)("id"));
  if (!product) return { error: "Produto não encontrado nesta empresa." };
  const parsed = parseProductInput(formText(form));
  if (!parsed.ok) return { error: FIX_FIELDS, fields: parsed.fields };
  const file = pickedFile(form.get("image"));
  const removeImage = form.get("removeImage") === "1";

  let imageKey: string | null | undefined;
  if (file) {
    const stored = await storeProductPhoto(product.id, file);
    if ("error" in stored) return { error: FIX_FIELDS, fields: { image: stored.error } };
    imageKey = stored.key;
  } else if (removeImage) {
    imageKey = null;
  }
  try {
    await updateCompanyProduct(companyId, product.id, { ...parsed.value, imageKey });
  } catch (err) {
    if (imageKey) await deleteBlobs([imageKey]);
    return fail("company.product_update_failed", err, "Não deu para salvar agora. Tente de novo.");
  }
  // A foto antiga sai do R2 depois que a nova (ou nenhuma) ficou gravada. Pedidos já feitos têm a cópia deles.
  if (imageKey !== undefined) await deleteBlobs([product.imageKey]);
  refreshArea();
  return { ok: "Produto salvo." };
}

/** Arquiva (some das listas e do pedido) ou volta o produto ao catálogo. */
export async function setProductArchivedAction(productId: string, archived: boolean): Promise<CompanyFormState> {
  const companyId = await currentCompanyId();
  if (!companyId) return NO_COMPANY;
  const product = await getCompanyProduct(companyId, productId);
  if (!product) return { error: "Produto não encontrado nesta empresa." };
  if (!archived && product.archived && (await activeProductCount(companyId)) >= MAX_ACTIVE_PRODUCTS) {
    return { error: `Já há ${MAX_ACTIVE_PRODUCTS} produtos ativos. Arquive outro antes.` };
  }
  try {
    await updateCompanyProduct(companyId, productId, { archived });
  } catch (err) {
    return fail("company.product_archive_failed", err, "Não deu para mudar agora. Tente de novo.");
  }
  refreshArea();
  return { ok: archived ? "Produto arquivado." : "Produto fora do arquivo." };
}
