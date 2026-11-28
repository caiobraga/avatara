import { cookies } from "next/headers";

/** "Meus pedidos" deste navegador, sem login: os ids ficam num cookie httpOnly. */
const ORDERS_COOKIE = "avatara_pedidos";

export async function myOrderIds(): Promise<string[]> {
  const jar = await cookies();
  return (jar.get(ORDERS_COOKIE)?.value ?? "")
    .split(",")
    .filter((id) => /^[\w-]{6,40}$/.test(id));
}

/** Só pode ser chamado de uma Server Action ou de um Route Handler. */
export async function rememberOrder(id: string): Promise<void> {
  const jar = await cookies();
  const ids = await myOrderIds();
  jar.set(ORDERS_COOKIE, [id, ...ids.filter((x) => x !== id)].slice(0, 30).join(","), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 90,
    path: "/",
  });
}
