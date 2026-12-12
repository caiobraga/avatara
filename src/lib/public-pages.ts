import type { Creator } from "@/db/schema";
import { listCreators } from "./market";

/**
 * Criadores com página pública (perfil e sala ao vivo), para os arquivos que
 * listam o site para buscadores e IAs. Se o D1 falhar (ou não existir, como no
 * build), devolve a lista vazia e registra o erro: o arquivo sai só com as
 * páginas fixas em vez de dar erro.
 */
export async function listPublicCreators(source: string): Promise<Creator[]> {
  try {
    return await listCreators();
  } catch (err) {
    console.error(JSON.stringify({ event: `${source}.creators_failed`, error: String(err) }));
    return [];
  }
}
