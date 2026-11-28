import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// Sem ISR nem "use cache": o cache só de leitura dos assets estáticos basta.
export default defineCloudflareConfig({ incrementalCache: staticAssetsIncrementalCache });
