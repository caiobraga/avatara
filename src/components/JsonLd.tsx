import { jsonLdHtml } from "@/lib/site";

/** Dados estruturados (schema.org) para buscadores, num `<script type="application/ld+json">`. */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(data) }} />;
}
