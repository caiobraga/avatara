import { existsSync } from "node:fs";

// O opennextjs-cloudflare build embute estes arquivos no bundle do Worker.
const ARQUIVOS = [".env", ".env.local", ".env.production", ".env.production.local"];
const achados = ARQUIVOS.filter((n) => existsSync(n));
if (achados.length) {
  console.error(
    `Deploy bloqueado: ${achados.join(", ")} iria para o bundle do Worker. Publique pelo Workers Builds ou de uma cópia sem esses arquivos.`,
  );
  process.exit(1);
}
