import { cookies } from "next/headers";
import { browserCreatorIds } from "@/app/criador/access";
import { AuthError, normalizeEmail, signIn, signUp } from "@/lib/auth";
import { callerKey, QuotaError, takeQuota, withinBurstLimit } from "@/lib/guard";

/**
 * Entrar ou criar a conta com e-mail e senha, com os freios de tentativa. Usado
 * pela página /entrar (conta/actions.ts) e pelo cadastro do criador, que pede a
 * conta só no envio (app/actions.ts). Só no servidor; não é ação de formulário.
 */

export type EnterKind = "signup" | "signin";
export type EnterResult = { accountId: string } | { error: string; field?: string };

/** O cookie antigo de avatar sai quando o avatar passa para a conta: o acesso fica só com ela. */
const CREATOR_COOKIE = "avatara_criador";

/** As mensagens de lib/auth.ts que falam do e-mail, não da senha. */
const EMAIL_ERROR = /^(Confira o e-mail|Já existe uma conta)/;

/** Os freios de tentativa: a cota do dia e as rajadas por e-mail e por rede. */
export async function guardAttempt(email: string): Promise<string | null> {
  try {
    await takeQuota("login");
  } catch (err) {
    if (err instanceof QuotaError) return err.message;
    throw err;
  }
  // Freio por e-mail: tentativas seguidas na mesma conta, de qualquer rede.
  if (!(await withinBurstLimit(`login:${normalizeEmail(email)}`))) {
    return "Muitas tentativas seguidas. Espere um minuto e tente de novo.";
  }
  if (!(await withinBurstLimit(`login:ip:${(await callerKey()) ?? "anon"}`))) {
    return "Muitas tentativas seguidas. Espere um minuto e tente de novo.";
  }
  return null;
}

/**
 * Cria a conta ou entra nela com os campos email, password e (ao criar)
 * confirm. Os avatares deste navegador ainda sem conta passam para ela.
 */
export async function enterAccount(kind: EnterKind, formData: FormData): Promise<EnterResult> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  if (kind === "signup" && password !== String(formData.get("confirm") ?? "")) {
    return { error: "As duas senhas não são iguais.", field: "confirm" };
  }
  const blocked = await guardAttempt(email);
  if (blocked) return { error: blocked };
  try {
    const browser = await browserCreatorIds();
    const entered = kind === "signup" ? await signUp(email, password, browser) : await signIn(email, password, browser);
    if (entered.claimed > 0) (await cookies()).delete(CREATOR_COOKIE);
    return { accountId: entered.accountId };
  } catch (err) {
    if (err instanceof AuthError) {
      // Os erros do e-mail (lib/auth.ts) vão para o campo dele; os outros, para a senha.
      return { error: err.message, field: EMAIL_ERROR.test(err.message) ? "email" : "password" };
    }
    console.error(JSON.stringify({ event: `auth.${kind}_failed`, error: String(err) }));
    return { error: "Não deu agora. Tente de novo." };
  }
}
