import { unstable_rethrow } from "next/navigation";
import { myCreatorIds } from "@/app/criador/access";
import { currentAccountId } from "./auth";
import { currentCompanyId } from "./company";

/**
 * Perfis da conta ou deste navegador. O menu do topo e a página de
 * cadastro mudam com isso (lib/nav.ts). Só no servidor.
 */
export type AccountRole = "creator" | "company";

export interface Account {
  signedIn: boolean;
  creatorIds: string[];
  companyId: string | null;
  /** Os perfis deste navegador, na ordem em que o menu os mostra. */
  roles: AccountRole[];
}

/**
 * Cada perfil é lido à parte: se a leitura da empresa falhar (o D1 fora, por
 * exemplo), o perfil de criador continua no menu, e a falha vai para o log.
 */
export async function currentAccount(): Promise<Account> {
  const [creators, company, signed] = await Promise.allSettled([myCreatorIds(), currentCompanyId(), currentAccountId()]);
  const read = <T>(r: PromiseSettledResult<T>, fallback: T, role: AccountRole): T => {
    if (r.status === "fulfilled") return r.value;
    // Erros internos do Next (renderização dinâmica, redirect) seguem adiante.
    unstable_rethrow(r.reason);
    const digest = (r.reason as { digest?: string } | null)?.digest;
    console.error(JSON.stringify({ event: "account.role_read_failed", role, error: String(r.reason), digest }));
    return fallback;
  };
  const creatorIds = read(creators, [] as string[], "creator");
  const companyId = read(company, null as string | null, "company");
  const roles: AccountRole[] = [];
  if (companyId) roles.push("company");
  const signedIn = Boolean(read(signed, null as string | null, "creator"));
  if (creatorIds.length) roles.push("creator");
  return { signedIn, creatorIds, companyId, roles };
}
