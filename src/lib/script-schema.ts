import * as z from "zod/v4";
import type { Marketplace } from "@/db/schema";

/**
 * O formato do roteiro que o Claude devolve (saída estruturada), o aviso de IA
 * e as listas que as páginas também mostram. Fica sem dependências além do zod
 * (do banco, só tipos), então importar daqui não traz o SDK do Claude.
 */

/** O aviso obrigatório: quem assiste precisa saber que é publicidade com avatar de IA. */
export const AI_DISCLOSURE = "Conteúdo feito com IA · #publi";
export const CAPTION_MAX = 150;

/** Proibidas para qualquer avatar, como nas regras de anúncio das plataformas. */
export const FORBIDDEN_CATEGORIES = [
  "apostas, cassinos e jogos de azar",
  "armas, munição e simulacros",
  "cigarros, vapes e tabaco",
  "medicamentos, ou suplementos com promessa de cura ou emagrecimento",
  "conteúdo adulto e sexual",
  "investimentos, criptoativos ou promessa de renda",
  "produtos falsificados ou réplicas de marca",
];

export const MARKETPLACE_LABEL: Record<Marketplace, string> = {
  tiktok_shop: "TikTok Shop",
  shopee: "Shopee",
  mercado_livre: "Mercado Livre",
  amazon: "Amazon",
  outro: "loja online",
};

export const ScriptSchema = z.object({
  categoria: z.string().describe("Categoria do produto em poucas palavras, ex.: 'beleza / skincare'"),
  bloqueado: z.boolean().describe("true se o produto não pode ser divulgado por este avatar"),
  motivo_bloqueio: z
    .string()
    .nullable()
    .describe("Se bloqueado, o motivo em uma frase para o vendedor. Senão, null."),
  gancho: z.string().describe("A primeira frase, que prende nos 3 primeiros segundos"),
  fala: z
    .string()
    .describe(
      "Tudo o que o avatar fala, do gancho ao convite final, em português falado, 25 a 45 segundos (70 a 120 palavras). Sem emojis, sem hashtags, sem indicações de cena.",
    ),
  legenda: z
    .string()
    .describe(`Legenda do post, até ${CAPTION_MAX} caracteres, terminando com '${AI_DISCLOSURE}'`),
  hashtags: z.array(z.string()).describe("4 a 6 hashtags sem o #"),
  alertas: z
    .array(z.string())
    .describe("Promessas do vendedor que você suavizou ou tirou, e por quê. Vazio se nada."),
});

export type Script = z.infer<typeof ScriptSchema>;
