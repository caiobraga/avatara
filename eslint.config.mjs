import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Substitui os ignores padrão do eslint-config-next.
  globalIgnores([
    // Ignores padrão do eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Gerados pela Cloudflare/OpenNext:
    "cloudflare-env.d.ts",
    ".open-next/**",
    ".wrangler/**",
    // Worklets prontos da @sapphi-red/web-noise-suppressor (copiados, minificados):
    "public/studio/ruido/**",
  ]),
]);

export default eslintConfig;
