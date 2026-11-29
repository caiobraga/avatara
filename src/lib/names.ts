/** Formas curtas de nomes para a interface e para a fala do avatar. */

/** "Luna Prado" -> "Luna". */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0];
}

/** "Fone Bluetooth com Cancelamento de Ruído ANC" -> "Fone Bluetooth"; "Sérum Vitamina C 10%" -> "Sérum Vitamina C". */
export function shortName(name: string): string {
  const words = name.split(/[(,]/)[0].trim().split(/\s+/);
  const connector = /^(com|de|da|do|das|dos|para|e|em)$/i;
  const out: string[] = [];
  let content = 0;
  for (const w of words) {
    if (content >= 2) {
      if (/^[A-Za-zÀ-ú]$/.test(w)) out.push(w); // "Vitamina C"
      break;
    }
    out.push(w);
    if (!connector.test(w) && w.length > 2) content++;
  }
  return out.join(" ");
}
