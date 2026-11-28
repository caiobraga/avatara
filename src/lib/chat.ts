import Anthropic from "@anthropic-ai/sdk";
import * as z from "zod/v4";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { chatConversations, chatMessages, type Creator, type Product } from "@/db/schema";
import { buildHistory, systemPrompt } from "./chat-prompt";
import type { ChatEvent } from "./chat-protocol";
import { CLAUDE_MODEL, SERVER_FALLBACK_BETA } from "./claude";
import { newId } from "./ids";

export { MAX_MESSAGE_CHARS, type ChatEvent } from "./chat-protocol";

/**
 * A conversa ao vivo com um avatar. O Claude fala como a persona do criador,
 * só com os fatos dos produtos cadastrados, e chama `mostrar_produto` para pôr
 * o cartão do produto na tela. As perguntas e as respostas ficam gravadas em
 * chat_messages, inclusive a parte já falada de uma resposta que falhou no meio.
 */

/** 20 perguntas e 20 respostas por conversa. */
const MAX_MESSAGES = 40;
const HISTORY_LIMIT = 20;
/** Chamadas ao modelo por turno: texto, cartão do produto e o fecho da fala. */
const MAX_TOOL_ROUNDS = 3;
/** Folga para 1 a 3 frases mais o JSON da ferramenta, sem cortá-lo. */
const MAX_OUTPUT_TOKENS = 1024;

export class ChatLimitError extends Error {}

/** A mensagem que o visitante vê quando o turno falha. Nunca expõe detalhes do provedor. */
export function chatErrorMessage(err: unknown): string {
  if (err instanceof ChatLimitError) return err.message;
  if (err instanceof Anthropic.RateLimitError) {
    return "Muita gente falando comigo agora. Tenta de novo em alguns segundos?";
  }
  return "Tive um probleminha para responder. Tenta de novo?";
}

const ShowProductInput = z.object({ produto_id: z.string() });

export async function getOrCreateConversation(
  creatorId: string,
  visitorId: string,
  conversationId: string | null,
): Promise<{ id: string; messageCount: number }> {
  if (conversationId) {
    const [c] = await db
      .select()
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.id, conversationId),
          eq(chatConversations.creatorId, creatorId),
          eq(chatConversations.visitorId, visitorId),
        ),
      );
    if (c) return { id: c.id, messageCount: c.messageCount };
  }
  const id = newId();
  await db.insert(chatConversations).values({ id, creatorId, visitorId });
  return { id, messageCount: 0 };
}

/** As últimas mensagens da conversa, na ordem (o índice chat_msg_conv_idx atende). */
async function loadHistory(conversationId: string) {
  const rows = await db
    .select({ role: chatMessages.role, content: chatMessages.content })
    .from(chatMessages)
    .where(eq(chatMessages.conversationId, conversationId))
    // created_at tem resolução de segundos: o rowid desempata a pergunta e a resposta do mesmo segundo.
    .orderBy(desc(chatMessages.createdAt), desc(sql`rowid`))
    .limit(HISTORY_LIMIT);
  return buildHistory(rows.reverse());
}

function showProductTool(ids: string[]): Anthropic.Beta.BetaTool[] {
  if (!ids.length) return [];
  return [
    {
      name: "mostrar_produto",
      description:
        "Mostra na tela o cartão de um produto desta sala (foto, preço e botão de compra). Chame sempre que falar de um produto.",
      input_schema: {
        type: "object",
        properties: { produto_id: { type: "string", enum: ids } },
        required: ["produto_id"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
  ];
}

/**
 * Roda um turno da conversa e emite eventos (texto em pedaços, cartões de
 * produto). Grava a mensagem do visitante e a resposta do avatar. Se o turno
 * falha no meio, grava o que já foi emitido e relança o erro.
 */
export async function runChatTurn(opts: {
  creator: Creator;
  products: Product[];
  conversationId: string;
  messageCount: number;
  message: string;
  signal: AbortSignal;
  emit: (e: ChatEvent) => void;
}): Promise<void> {
  const { creator, products, conversationId, message, signal, emit } = opts;
  if (opts.messageCount >= MAX_MESSAGES) {
    throw new ChatLimitError("Esta conversa chegou ao limite. Recarregue a sala para começar outra.");
  }

  const history = await loadHistory(conversationId);
  await db.insert(chatMessages).values({ id: newId(), conversationId, role: "user", content: message });

  const ids = products.map((p) => p.id);
  const tools = showProductTool(ids);
  const system = systemPrompt(creator, products);
  const client = new Anthropic();
  const messages: Anthropic.Beta.BetaMessageParam[] = [...history, { role: "user", content: message }];
  let reply = "";
  let shownProduct: string | null = null;
  let inputTokens = 0;
  let outputTokens = 0;
  let failure: unknown = null;

  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const stream = client.beta.messages.stream(
        {
          model: CLAUDE_MODEL,
          max_tokens: MAX_OUTPUT_TOKENS,
          output_config: { effort: "low" },
          system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
          tools,
          messages,
          betas: [SERVER_FALLBACK_BETA],
          fallbacks: "default",
        },
        { signal },
      );
      stream.on("text", (delta) => {
        reply += delta;
        emit({ type: "text", delta });
      });

      let final: Anthropic.Beta.BetaMessage;
      try {
        final = await stream.finalMessage();
      } catch (err) {
        if (err instanceof Anthropic.APIError || signal.aborted) throw err;
        // JSON de ferramenta que não deu para ler: segue sem o cartão.
        break;
      }
      inputTokens += final.usage.input_tokens;
      outputTokens += final.usage.output_tokens;

      if (final.stop_reason === "refusal") {
        if (!reply) {
          const msg = "Essa eu não posso responder. Quer saber de algum produto da sala?";
          reply = msg;
          emit({ type: "text", delta: msg });
        }
        break;
      }
      const toolUses = final.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (final.stop_reason !== "tool_use" || toolUses.length === 0) break;

      messages.push({ role: "assistant", content: final.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map((tu) => {
        const parsed = ShowProductInput.safeParse(tu.input);
        if (!parsed.success || !ids.includes(parsed.data.produto_id)) {
          return { type: "tool_result", tool_use_id: tu.id, is_error: true, content: "Produto inválido." };
        }
        if (!shownProduct) {
          shownProduct = parsed.data.produto_id;
          emit({ type: "product", productId: shownProduct });
        }
        return { type: "tool_result", tool_use_id: tu.id, content: "Cartão exibido na tela." };
      });
      messages.push({ role: "user", content: results });
      if (reply && !/\s$/.test(reply)) {
        reply += " ";
        emit({ type: "text", delta: " " });
      }
    }
  } catch (err) {
    failure = err;
  }

  // Nada foi dito: não há o que gravar, a rota mostra o erro.
  if (failure && !reply.trim()) throw failure;

  if (!failure && !reply.trim()) {
    reply = "Hmm, me perdi aqui. Pode repetir?";
    emit({ type: "text", delta: reply });
  }
  // Sem marcador no texto parcial: ele volta ao modelo como histórico.
  await db.insert(chatMessages).values({
    id: newId(),
    conversationId,
    role: "assistant",
    content: reply.trim(),
    productId: shownProduct,
    inputTokens,
    outputTokens,
  });
  await db
    .update(chatConversations)
    .set({ messageCount: sql`${chatConversations.messageCount} + 2` })
    .where(eq(chatConversations.id, conversationId));
  console.log(
    JSON.stringify({
      event: "chat.turn",
      creatorId: creator.id,
      conversationId,
      inputTokens,
      outputTokens,
      partial: Boolean(failure),
    }),
  );
  if (failure) throw failure;
}
