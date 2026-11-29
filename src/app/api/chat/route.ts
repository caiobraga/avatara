import { getCloudflareContext } from "@opennextjs/cloudflare";
import * as z from "zod/v4";
import {
  chatErrorMessage,
  getOrCreateConversation,
  MAX_MESSAGE_CHARS,
  runChatTurn,
  type ChatEvent,
} from "@/lib/chat";
import { claudeConfigured } from "@/lib/claude";
import { callerKey, QuotaError, rejectCrossSite, takeQuota, withinBurstLimit } from "@/lib/guard";
import { getCreator, listProducts } from "@/lib/market";

const Body = z.object({
  creatorId: z.string().min(1).max(60),
  conversationId: z.string().max(60).nullable().optional(),
  message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
});

/** O turno termina dentro do waitUntil (até 30 s), mesmo se o visitante sair. */
const TURN_TIMEOUT_MS = 25_000;

/**
 * Conversa ao vivo com um avatar, em Server-Sent Events: o texto chega em
 * pedaços e o avatar começa a falar antes da resposta terminar.
 */
export async function POST(request: Request) {
  const blocked = rejectCrossSite(request);
  if (blocked) return blocked;
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Mensagem inválida." }, { status: 400 });
  const { creatorId, conversationId, message } = parsed.data;

  const creator = await getCreator(creatorId);
  if (!creator || !creator.licenseActive) {
    return Response.json({ error: "Este avatar não está disponível." }, { status: 404 });
  }
  if (!claudeConfigured()) {
    console.error(JSON.stringify({ event: "chat.not_configured" }));
    return Response.json(
      { error: "A sala ao vivo está em manutenção. Tente de novo mais tarde." },
      { status: 503 },
    );
  }
  const visitor = (await callerKey()) ?? "anon";
  // Primeiro a rajada (sem custo em D1), depois o teto diário.
  if (!(await withinBurstLimit(`chat:${visitor}`))) {
    return Response.json(
      { error: "Calma! Uma pergunta de cada vez." },
      { status: 429, headers: { "Retry-After": "10" } },
    );
  }
  try {
    await takeQuota("chat", visitor);
  } catch (err) {
    if (err instanceof QuotaError) return Response.json({ error: err.message }, { status: 429 });
    throw err;
  }
  const [products, conv] = await Promise.all([
    listProducts(creator.id),
    getOrCreateConversation(creator.id, visitor, conversationId ?? null),
  ]);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: ChatEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          // o visitante fechou a sala; o turno termina e é gravado mesmo assim
        }
      };
      emit({ type: "meta", conversationId: conv.id });
      // No Workers, trabalho pendente pode ser cancelado se o visitante sair:
      // waitUntil garante que o turno termine e seja gravado (até 30 s). Por
      // isso o turno tem o próprio prazo, e não segue request.signal.
      const work = (async () => {
        try {
          await runChatTurn({
            creator,
            products,
            conversationId: conv.id,
            messageCount: conv.messageCount,
            message,
            signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
            emit,
          });
          emit({ type: "done" });
        } catch (err) {
          console.error(JSON.stringify({ event: "chat.failed", creatorId, error: String(err) }));
          emit({ type: "error", message: chatErrorMessage(err) });
        } finally {
          try {
            controller.close();
          } catch {
            // já fechado
          }
        }
      })();
      try {
        getCloudflareContext().ctx.waitUntil(work);
      } catch {
        // fora do Workers
      }
      await work;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
    },
  });
}
