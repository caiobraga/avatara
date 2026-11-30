/**
 * Roupas prontas para gerar com IA (lib/outfits.ts) e a regra do que não se
 * gera. Sem servidor: a tela mostra os mesmos botões.
 */

export interface OutfitPreset {
  id: string;
  label: string;
  /** Em inglês: o FLUX.2 segue melhor. */
  prompt: string;
}

export const OUTFIT_PRESETS: OutfitPreset[] = [
  { id: "blazer", label: "Blazer preto", prompt: "a black tailored blazer over a plain white t-shirt" },
  { id: "camisa", label: "Camisa social branca", prompt: "a crisp white button-up dress shirt" },
  { id: "terno", label: "Terno azul-marinho", prompt: "a navy blue suit with a light blue shirt" },
  { id: "moletom", label: "Moletom casual", prompt: "a cozy heather gray hoodie" },
  { id: "jeans", label: "Jaqueta jeans", prompt: "a classic blue denim jacket over a white t-shirt" },
  { id: "tricot", label: "Suéter de tricô", prompt: "a cream cable-knit sweater" },
  { id: "academia", label: "Roupa de academia", prompt: "a fitted black athletic training top" },
  { id: "jaleco", label: "Jaleco branco", prompt: "a white lab coat over a light blue shirt" },
  { id: "chef", label: "Dólmã de chef", prompt: "a white double-breasted chef jacket" },
];

/** Acessórios que a IA pode tirar da foto (em inglês para o FLUX.2). */
export const ACCESSORIES: OutfitPreset[] = [
  { id: "fones", label: "Fones de ouvido", prompt: "the headphones or headset" },
  { id: "microfone", label: "Microfone e fios", prompt: "any microphone and all cables or wires" },
  { id: "oculos", label: "Óculos", prompt: "the eyeglasses or sunglasses" },
  { id: "chapeu", label: "Boné ou chapéu", prompt: "the cap or hat" },
];

/** Pedidos que não geramos: o rosto é de uma pessoa real, a roupa fica sempre apropriada para vídeo. */
const BLOCKED =
  /(?<!\p{L})(nu|nua|nus|nuas|pelad[oa]s?|sem roupa|lingerie|calcinha|cueca|suti[aã]|biqu[ií]ni|sunga|topless|transparente|seminu[a]?|sexy|sensual|er[oó]tic[oa]|fetiche|naked|nude|underwear|bikini)(?!\p{L})/iu;

export function outfitRefusal(description: string): string | null {
  const d = description.trim();
  if (d.length < 3) return "Descreva a roupa (por exemplo: camisa polo verde).";
  if (d.length > 200) return "Descreva a roupa em até 200 caracteres.";
  if (BLOCKED.test(d)) return "Só geramos roupas apropriadas para vídeo. Descreva outra roupa.";
  return null;
}
