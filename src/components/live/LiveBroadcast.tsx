"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { backdropStyle, LiveBadge } from "@/components/ui";
import { MAX_MESSAGE_CHARS, type ChatEvent } from "@/lib/chat-protocol";
import { readSse } from "@/lib/sse";

/**
 * Live paga por minuto, para levar ao TikTok LIVE: o palco 9:16 à esquerda é
 * o que se captura (TikTok LIVE Studio ou OBS, captura de janela recortada no
 * palco); o painel à direita é do operador, que digita as perguntas do chat do
 * TikTok e mostra os produtos. O servidor reserva o tempo de cada sessão e
 * acerta a conta com a Anam ao fechar (lib/live.ts); esta tela só avisa que
 * segue no ar e mostra o tempo.
 */

export interface BroadcastProduct {
  id: string;
  name: string;
  price: string;
  emoji: string;
  /** URL pública da foto do produto; sem ela, o emoji. */
  image: string | null;
}

export interface BroadcastProps {
  orderId: string;
  liveKey: string | null;
  creator: { id: string; name: string; handle: string; imageUrl: string; backdrop: [string, string]; greeting: string };
  products: BroadcastProduct[];
  initialRemaining: number;
  tickSeconds: number;
  /** Menos que isto no pacote, o servidor não abre outra sessão. */
  minStartSeconds: number;
}

type Client = import("@anam-ai/js-sdk").AnamClient;
type TickResult = { remaining?: number; stop?: string };
type LogEntry = { id: number; q: string; a: string };

/** Uma sessão que caiu antes disto não volta sozinha: evita um laço de reconexões. */
const AUTO_RESUME_MIN_MS = 60_000;

function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export function LiveBroadcast({
  orderId,
  liveKey,
  creator,
  products,
  initialRemaining,
  tickSeconds,
  minStartSeconds,
}: BroadcastProps) {
  const videoId = `broadcast-${orderId}`;
  const inputId = useId();
  const [state, setState] = useState<"idle" | "connecting" | "live" | "ended">(initialRemaining > 0 ? "idle" : "ended");
  const [remaining, setRemaining] = useState(initialRemaining);
  const [subtitle, setSubtitle] = useState("");
  const [product, setProduct] = useState<BroadcastProduct | null>(null);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const clientRef = useRef<Client | null>(null);
  const conversationId = useRef<string | null>(null);
  const tickRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  /** Cada abertura ganha um número: uma abertura antiga que termina depois não toma o palco. */
  const epochRef = useRef(0);
  const disposedRef = useRef(false);
  const busyRef = useRef(false);
  const askAbort = useRef<AbortController | null>(null);
  const logId = useRef(0);
  const liveSince = useRef(0);
  const startRef = useRef<() => Promise<void>>(async () => undefined);

  const headers = useCallback(
    (): HeadersInit => ({ "Content-Type": "application/json", ...(liveKey ? { "x-live-key": liveKey } : {}) }),
    [liveKey],
  );

  const tick = useCallback(
    async (close = false): Promise<TickResult> => {
      const res = await fetch(`/api/live/${orderId}/tick`, {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ close }),
        keepalive: close,
      }).catch(() => null);
      const data = ((await res?.json().catch(() => null)) ?? {}) as TickResult;
      if (typeof data.remaining === "number" && !disposedRef.current) setRemaining(data.remaining);
      return data;
    },
    [orderId, headers],
  );

  /** Tira o avatar do ar e fecha a conta da sessão no servidor. */
  const stop = useCallback(async (): Promise<TickResult> => {
    epochRef.current += 1;
    clearInterval(tickRef.current);
    askAbort.current?.abort();
    const c = clientRef.current;
    clientRef.current = null;
    if (c) await c.stopStreaming().catch(() => undefined);
    const result = await tick(true);
    if (!disposedRef.current) {
      setSubtitle("");
      setState(typeof result.remaining === "number" && result.remaining <= 0 ? "ended" : "idle");
    }
    return result;
  }, [tick]);

  const start = useCallback(async () => {
    const epoch = ++epochRef.current;
    setError(null);
    setState("connecting");
    let c: Client | null = null;
    try {
      const res = await fetch(`/api/live/${orderId}/session`, { method: "POST", headers: headers(), body: "{}" });
      const data = (await res.json().catch(() => ({}))) as { sessionToken?: string; remaining?: number; error?: string };
      if (!res.ok || !data.sessionToken) throw new Error(data.error ?? "Não deu para abrir o avatar.");
      if (typeof data.remaining === "number") setRemaining(data.remaining);
      const { createClient, AnamEvent, MessageRole } = await import("@anam-ai/js-sdk");
      const client = createClient(data.sessionToken, { disableInputAudio: true });
      c = client;
      const spoken = new Map<string, string>();
      client.addListener(AnamEvent.VIDEO_PLAY_STARTED, () => {
        if (clientRef.current === client) setState("live");
      });
      client.addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, (ev) => {
        if (ev.role !== MessageRole.PERSONA || clientRef.current !== client) return;
        const text = (spoken.get(ev.id) ?? "") + ev.content;
        spoken.set(ev.id, text);
        setSubtitle(text.slice(-140));
        if (ev.endOfSpeech || ev.interrupted) setTimeout(() => setSubtitle(""), 1800);
      });
      client.addListener(AnamEvent.CONNECTION_CLOSED, () => {
        if (clientRef.current !== client) return;
        // A Anam fechou a sessão (o teto da reserva, ou uma queda): acerta a conta e,
        // se ainda há tempo e a sessão durou, volta ao ar sozinha.
        const lasted = Date.now() - liveSince.current;
        void stop().then((r) => {
          if (disposedRef.current) return;
          if (r.stop) setError(r.stop);
          else if ((r.remaining ?? 0) >= minStartSeconds && lasted >= AUTO_RESUME_MIN_MS) void startRef.current();
          else if ((r.remaining ?? 0) > 0) setError("A sessão do avatar caiu. Ponha no ar de novo.");
        });
      });
      await client.streamToVideoElement(videoId);
      // A página fechou ou outra abertura começou enquanto esta conectava.
      if (disposedRef.current || epoch !== epochRef.current) {
        await client.stopStreaming().catch(() => undefined);
        if (!clientRef.current) await tick(true);
        return;
      }
      clientRef.current = client;
      liveSince.current = Date.now();
      clearInterval(tickRef.current);
      tickRef.current = setInterval(() => {
        void tick().then((r) => {
          if (clientRef.current !== client) return;
          if (r.stop) {
            setError(r.stop);
            void stop();
          } else if (r.remaining !== undefined && r.remaining <= 0) void stop();
        });
      }, tickSeconds * 1000);
      client.talk(creator.greeting).catch(() => undefined);
    } catch (err) {
      // A sessão pode ter sido reservada: fecha a conta antes de voltar ao início.
      await c?.stopStreaming().catch(() => undefined);
      if (epoch === epochRef.current) await tick(true);
      if (!disposedRef.current && epoch === epochRef.current) {
        setError(err instanceof Error ? err.message : "Não deu para abrir o avatar.");
        setState("idle");
      }
    }
  }, [orderId, headers, videoId, tick, stop, tickSeconds, minStartSeconds, creator.greeting]);

  useEffect(() => {
    startRef.current = start;
  }, [start]);

  // Sair da página ou fechar a aba tira o avatar do ar e fecha a conta.
  useEffect(() => {
    disposedRef.current = false;
    const onHide = () => {
      if (clientRef.current) void tick(true);
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      disposedRef.current = true;
      epochRef.current += 1;
      clearInterval(tickRef.current);
      askAbort.current?.abort();
      const c = clientRef.current;
      clientRef.current = null;
      if (c) {
        void c.stopStreaming().catch(() => undefined);
        void tick(true);
      }
    };
  }, [tick]);

  // Contagem local entre as batidas, só para a tela.
  useEffect(() => {
    if (state !== "live") return;
    const t = setInterval(() => setRemaining((r) => Math.max(0, r - 1)), 1000);
    return () => clearInterval(t);
  }, [state]);

  async function ask(text: string) {
    const c = clientRef.current;
    if (!c || busyRef.current || !text.trim()) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setQuestion("");
    const id = ++logId.current;
    setLog((l) => [...l, { id, q: text, a: "" }]);
    const abort = new AbortController();
    askAbort.current = abort;
    c.interruptPersona();
    const stream = c.createTalkMessageStream();
    let chain: Promise<unknown> = Promise.resolve();
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: headers(),
        signal: abort.signal,
        body: JSON.stringify({
          creatorId: creator.id,
          conversationId: conversationId.current,
          message: text.slice(0, MAX_MESSAGE_CHARS),
          liveOrderId: orderId,
        }),
      });
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? "Não consegui responder agora.");
      }
      for await (const ev of readSse<ChatEvent>(res.body)) {
        if (ev.type === "meta") conversationId.current = ev.conversationId;
        else if (ev.type === "text") {
          chain = chain.then(() => (stream.isActive() ? stream.streamMessageChunk(ev.delta, false) : undefined)).catch(() => undefined);
          setLog((l) => l.map((x) => (x.id === id ? { ...x, a: x.a + ev.delta } : x)));
        } else if (ev.type === "product") {
          const p = products.find((x) => x.id === ev.productId);
          if (p) setProduct(p);
        } else if (ev.type === "error") throw new Error(ev.message);
      }
    } catch (err) {
      // Sem resposta, a linha da pergunta sai do registro.
      setLog((l) => l.filter((x) => x.id !== id || x.a));
      if (!abort.signal.aborted) setError(err instanceof Error ? err.message : "Não consegui responder agora.");
    } finally {
      chain = chain.then(() => (stream.isActive() ? stream.endMessage() : undefined)).catch(() => undefined);
      await chain;
      if (askAbort.current === abort) askAbort.current = null;
      busyRef.current = false;
      if (!disposedRef.current) setBusy(false);
    }
  }

  const live = state === "live";
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,420px)_1fr]">
      {/* Palco: é isto que vai para o TikTok LIVE. Sem botões dentro dele. */}
      <div
        className="relative mx-auto aspect-[9/16] w-full max-w-[420px] overflow-hidden rounded-[28px] ring-1 ring-black/5"
        style={backdropStyle(creator.backdrop)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
        <img
          src={creator.imageUrl}
          alt=""
          className={`absolute inset-0 size-full object-cover object-top transition-opacity duration-700 ${live ? "opacity-0" : "opacity-100"}`}
        />
        <video
          id={videoId}
          autoPlay
          playsInline
          className={`absolute inset-0 size-full object-cover transition-opacity duration-700 ${live ? "opacity-100" : "opacity-0"}`}
        />
        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 rounded-full bg-black/45 py-1 pl-3 pr-3 text-white backdrop-blur">
            <div className="leading-tight">
              <p className="text-sm font-semibold">{creator.name}</p>
              <p className="text-[11px] text-white/70">{creator.handle}</p>
            </div>
            {live && <LiveBadge className="ml-1 tracking-wide" />}
          </div>
          <div className="flex flex-col items-end gap-1 text-[11px] font-semibold text-white">
            <span className="rounded-full bg-black/55 px-2 py-1 backdrop-blur">✦ Avatar de IA</span>
            <span className="rounded-full bg-black/55 px-2 py-1 backdrop-blur">#publi</span>
          </div>
        </div>
        {subtitle && (
          <div className="absolute inset-x-4 bottom-32 text-center">
            <span className="rounded-xl bg-black/60 px-3 py-1.5 text-[15px] leading-snug text-white backdrop-blur [box-decoration-break:clone]">
              {subtitle}
            </span>
          </div>
        )}
        {product && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-2xl bg-white/90 p-3 shadow-lg backdrop-blur">
            {product.image ? (
              // eslint-disable-next-line @next/next/no-img-element -- foto do produto no R2
              <img src={product.image} alt="" className="size-12 shrink-0 rounded-xl object-cover" />
            ) : (
              <span className="text-3xl" aria-hidden>
                {product.emoji}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{product.name}</p>
              <p className="text-sm font-bold text-brand tabular-nums">{product.price}</p>
            </div>
          </div>
        )}
      </div>

      {/* Painel do operador: fica fora da captura. */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3 card-sheen rounded-[28px] p-4 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 sm:p-5">
          <div className="mr-auto">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">Tempo que resta</p>
            <p className="text-4xl font-black tracking-tight text-ink tabular-nums">{clock(remaining)}</p>
          </div>
          {state === "ended" ? (
            <p className="text-sm font-medium text-stone-600">Os minutos desta live acabaram.</p>
          ) : live || state === "connecting" ? (
            <button
              onClick={() => void stop()}
              disabled={state === "connecting"}
              className="h-11 rounded-full bg-ink px-5 text-sm font-semibold text-white transition hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:opacity-50"
            >
              {state === "connecting" ? "Conectando…" : "Tirar do ar"}
            </button>
          ) : (
            <button onClick={() => void start()} className="h-11 rounded-full bg-rose-600 px-5 text-sm font-semibold text-white shadow-[0_8px_24px_-10px_rgba(225,29,72,0.7)] transition hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600">
              Pôr o avatar no ar
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-900 ring-1 ring-red-200">
            {error}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          className="space-y-3 card-sheen rounded-[28px] p-4 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 sm:p-5"
        >
          <label htmlFor={inputId} className="block font-bold tracking-tight text-ink">
            Pergunta do chat do TikTok
          </label>
          <div className="flex gap-2">
            <input
              id={inputId}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              maxLength={MAX_MESSAGE_CHARS}
              disabled={!live}
              placeholder={live ? "Ex.: serve para pele oleosa?" : "Ponha o avatar no ar primeiro"}
              className="h-11 w-full rounded-2xl bg-white px-4 text-sm text-ink ring-1 ring-black/10 outline-none transition placeholder:text-stone-400 focus:ring-2 focus:ring-brand-2"
            />
            <button
              disabled={!live || busy || !question.trim()}
              className="h-11 shrink-0 rounded-full bg-ink px-5 text-sm font-semibold text-white transition hover:bg-ink/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:opacity-40"
            >
              {busy ? "Falando…" : "Responder"}
            </button>
          </div>
          <p className="text-xs text-muted">
            O TikTok não entrega os comentários da live para outros apps: copie a pergunta aqui. O avatar só fala o que
            está nos produtos da live.
          </p>
        </form>

        {products.length > 0 && (
          <div className="card-sheen rounded-[28px] p-4 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 sm:p-5">
            <p className="mb-3 font-bold tracking-tight text-ink">Produtos da live</p>
            <div className="flex flex-wrap gap-2">
              {products.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={!live || busy}
                  onClick={() => {
                    setProduct(p);
                    void ask(`Apresente o produto ${p.name}.`);
                  }}
                  className="rounded-full bg-white px-3 py-1.5 text-sm font-medium text-ink ring-1 ring-black/10 transition hover:ring-brand-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:opacity-40"
                >
                  {p.emoji} {p.name} · {p.price}
                </button>
              ))}
            </div>
          </div>
        )}

        {log.length > 0 && (
          <ol className="space-y-3 text-sm card-sheen rounded-[28px] p-4 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 sm:p-5">
            {log
              .slice(-6)
              .reverse()
              .map((x) => (
                <li key={x.id}>
                  <p className="font-medium">{x.q}</p>
                  <p className="text-stone-600">{x.a || "…"}</p>
                </li>
              ))}
          </ol>
        )}
      </div>
    </div>
  );
}
