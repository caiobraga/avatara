import { serializeJsonLd } from "@/lib/structured-data";

/**
 * Um bloco JSON-LD (lib/structured-data.ts) na página. É dado, não código: vai
 * num <script> nativo, não no next/script. O texto sai escapado (serializeJsonLd),
 * então uma bio com "</script>" não fecha a tag.
 */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
