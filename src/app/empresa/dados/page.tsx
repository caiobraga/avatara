import { redirect } from "next/navigation";

/** "Dados da empresa" virou o Perfil: o endereço antigo continua valendo. */
export default function CompanyDataPage(): never {
  redirect("/empresa/perfil");
}
