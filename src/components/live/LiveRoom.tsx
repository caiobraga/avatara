"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { backdropStyle, LiveBadge } from "@/components/ui";
import { MAX_MESSAGE_CHARS, type ChatEvent } from "@/lib/chat-protocol";
import { firstName, shortName } from "@/lib/names";
import { readSse } from "@/lib/sse";
import { AnamStage, VoiceStage, type StageApi } from "./stages";

export interface RoomProduct {
  id: string;
  name: string;
  price: string;
  marketplace: string;
  emoji: string;
  url: string | null;
}

export interface RoomCreator {
  id: string;
  name: string;
  handle: string;
  imageUrl: string;
  idleVideoUrl: string | null;
  greeting: string;
  gender: "F" | "M";
  backdrop: [string, string];
  pitch: number;
  rate: number;
  /** Tem vídeo realista ao vivo (Anam) configurado. */
  realtime: boolean;
}

interface Line {
  id: number;
  role: "user" | "assistant" | "system";
  text: string;
}

// Tipos mínimos do reconhecimento de voz do navegador (não estão no lib.dom).
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getRecognition(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noopSubscribe = () => () => {};

/** Erros do reconhecimento de voz que valem um aviso na conversa. */
const MIC_ERRORS: Record<string, string> = {
  "not-allowed": "Libere o microfone nas permissões do navegador para falar comigo.",
  "no-speech": "Não ouvi nada. Tenta de novo?",
};

export function LiveRoom({ creator, products }: { creator: RoomCreator; products: RoomProduct[] }) {
  const first = firstName(creator.name);
  const [mode, setMode] = useState<"anam" | "voice">(creator.realtime ? "anam" : "voice");
  const [ready, setReady] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [joined, setJoined] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [subtitle, setSubtitle] = useState("");
  const [product, setProduct] = useState<RoomProduct | null>(null);
  const [input, setInput] = useState("");
  // busy só desabilita os botões; a trava do envio é busyRef, que nenhuma closure antiga lê desatualizado.
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const conversationId = useRef<string | null>(null);
  const apiRef = useRef<StageApi | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const nextId = useRef(0);
  const busyRef = useRef(false);
  /** O texto da fala em curso, para o palco de voz repetir se o vídeo cair no meio. */
  const speechRef = useRef("");
  /** O vídeo caiu e o palco de voz ainda não assumiu a fala. */
  const fellBackRef = useRef(false);

  // Só no navegador: o servidor não sabe se há microfone.
  const micSupported = useSyncExternalStore(
    noopSubscribe,
    () => Boolean(getRecognition()),
    () => false,
  );
  /** A conversa acompanha o fim: medido na rolagem, antes do conteúdo novo chegar. */
  const stickRef = useRef(true);
  useEffect(() => {
    // Acompanha o fim só para quem já está lá: quem rolou para cima para ler fica onde está.
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTo({ top: el.scrollHeight, behavior: busy ? "auto" : "smooth" });
  }, [lines, busy]);
  useEffect(
    () => () => {
      abortRef.current?.abort();
      recRef.current?.stop();
    },
    [],
  );

  const addSystem = useCallback((text: string) => {
    const id = nextId.current++;
    setLines((l) => [...l, { id, role: "system", text }]);
  }, []);

  /** Fala um texto inteiro (a saudação, ou a fala que o vídeo não terminou). */
  const sayAll = useCallback((text: string) => {
    speechRef.current = text;
    const api = apiRef.current;
    if (!api || !text) return;
    const turn = api.beginTurn();
    turn.push(text);
    turn.end();
  }, []);

  const onReady = useCallback(
    (a: StageApi) => {
      apiRef.current = a;
      setReady(true);
      if (!fellBackRef.current) return;
      fellBackRef.current = false;
      // Com um envio em curso, o próprio envio passa a fala para o palco novo.
      if (!busyRef.current) sayAll(speechRef.current);
    },
    [sayAll],
  );

  const onFallback = useCallback(
    (reason: string) => {
      console.warn("avatar ao vivo indisponível:", reason);
      fellBackRef.current = true;
      setMode("voice");
      addSystem("Vídeo ao vivo indisponível agora. Seguimos com voz e legenda.");
    },
    [addSystem],
  );

  const onSpeaking = useCallback((on: boolean) => {
    setSpeaking(on);
    // A fala terminou: nada a repetir se o vídeo cair depois.
    if (!on && !busyRef.current && !fellBackRef.current) speechRef.current = "";
  }, []);

  const join = useCallback(() => {
    if (joined) return;
    setJoined(true);
    // Dentro do clique e em qualquer modo: libera a voz do aparelho (iOS), a reserva se o vídeo cair.
    if (typeof speechSynthesis !== "undefined") {
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(""));
    }
    const id = nextId.current++;
    setLines([{ id, role: "assistant", text: creator.greeting }]);
    void apiRef.current?.start().catch(() => undefined);
    sayAll(creator.greeting);
  }, [creator.greeting, joined, sayAll]);

  const send = useCallback(
    async (raw: string) => {
      const message = raw.trim().slice(0, MAX_MESSAGE_CHARS);
      if (!message || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      let stage = apiRef.current;
      stage?.interrupt();
      speechRef.current = "";
      setSubtitle("");
      setInput("");
      let turn = stage?.beginTurn();
      /** O palco mudou (o vídeo caiu): o palco novo fala do começo o que já chegou. */
      const followStage = () => {
        const now = apiRef.current;
        if (!now || now === stage) return false;
        stage = now;
        fellBackRef.current = false;
        turn = now.beginTurn();
        turn.push(speechRef.current);
        return true;
      };

      const userId = nextId.current++;
      const replyId = nextId.current++;
      // Quem pergunta quer ver a resposta.
      stickRef.current = true;
      setLines((l) => [
        ...l,
        { id: userId, role: "user", text: message },
        { id: replyId, role: "assistant", text: "" },
      ]);
      const updateReply = (change: (x: Line) => Line) =>
        setLines((l) => l.map((x) => (x.id === replyId ? change(x) : x)));

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ creatorId: creator.id, conversationId: conversationId.current, message }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error ?? "Não consegui responder agora.");
        }
        for await (const ev of readSse<ChatEvent>(res.body)) {
          switch (ev.type) {
            case "meta":
              conversationId.current = ev.conversationId;
              break;
            case "text":
              speechRef.current += ev.delta;
              if (!followStage()) turn?.push(ev.delta);
              updateReply((x) => ({ ...x, text: x.text + ev.delta }));
              break;
            case "product": {
              const p = products.find((x) => x.id === ev.productId);
              if (p) setProduct(p);
              break;
            }
            case "error":
              throw new Error(ev.message);
            case "done":
              break;
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "Não consegui responder agora.";
        const id = nextId.current++;
        setLines((l) => [...l.filter((x) => !(x.id === replyId && !x.text)), { id, role: "system", text: msg }]);
      } finally {
        followStage();
        turn?.end();
        busyRef.current = false;
        setBusy(false);
      }
    },
    [creator.id, products],
  );

  const listen = useCallback(() => {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = getRecognition();
    if (!Ctor) return;
    const rec = new Ctor();
    recRef.current = rec;
    rec.lang = "pt-BR";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript ?? "";
      if (text) void send(text);
    };
    rec.onend = () => {
      setListening(false);
      if (recRef.current === rec) recRef.current = null;
    };
    rec.onerror = (e) => {
      setListening(false);
      const msg = MIC_ERRORS[e.error];
      if (msg) addSystem(msg);
    };
    setListening(true);
    rec.start();
  }, [addSystem, listening, send]);

  const suggestions = [
    ...products.slice(0, 2).map((p) => `O que você acha de ${shortName(p.name)}?`),
    "Você é uma pessoa de verdade?",
  ];
  const stageProps = {
    creatorId: creator.id,
    posterUrl: creator.imageUrl,
    posterAlt: `Avatar de IA de ${creator.name}`,
    idleVideoUrl: creator.idleVideoUrl,
    onReady,
    onSubtitle: setSubtitle,
    onSpeaking,
  };
  const micLabel = listening ? "Parar de ouvir" : "Falar com o microfone";

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)]">
      {/* Palco vertical 9:16; no celular a altura é cortada para o campo de mensagem caber na tela */}
      <div
        className={`relative mx-auto aspect-[9/16] max-h-[70svh] w-full max-w-[440px] overflow-hidden rounded-[32px] shadow-[0_30px_80px_-30px_rgba(46,52,120,0.45)] ring-1 transition-shadow duration-500 lg:max-h-none ${
          speaking ? "ring-2 ring-brand-2/60" : "ring-black/5"
        }`}
        style={backdropStyle(creator.backdrop)}
      >
        <div className="glass-blob animate-float absolute -right-16 top-24 size-48" aria-hidden />
        {mode === "anam" ? (
          <AnamStage key="anam" {...stageProps} onFallback={onFallback} />
        ) : (
          <VoiceStage
            key="voice"
            {...stageProps}
            gender={creator.gender}
            pitch={creator.pitch}
            rate={creator.rate}
          />
        )}

        {/* topo: criador e selos */}
        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 rounded-full bg-black/45 py-1 pl-1 pr-3 text-white backdrop-blur">
            {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
            <img src={creator.imageUrl} alt={`Retrato de ${creator.name}, avatar de IA`} className="size-8 rounded-full bg-white/20 object-cover object-top" />
            <div className="leading-tight">
              <p className="text-sm font-semibold">{creator.name}</p>
              <p className="text-[11px] text-white/70">{creator.handle}</p>
            </div>
            <LiveBadge className="ml-1 tracking-wide" />
          </div>
          <div className="flex flex-col items-end gap-1 text-[10px] font-semibold text-white">
            <span className="rounded-full bg-black/55 px-2 py-1 backdrop-blur">✦ Avatar de IA</span>
            <span className="rounded-full bg-black/55 px-2 py-1 backdrop-blur">#publi</span>
          </div>
        </div>

        {/* legenda */}
        {subtitle && (
          <div className="absolute inset-x-4 bottom-36 text-center">
            <span className="rounded-xl bg-black/60 px-3 py-1.5 text-[15px] leading-snug text-white backdrop-blur [box-decoration-break:clone]">
              {subtitle}
            </span>
          </div>
        )}

        {/* cartão do produto */}
        {product && (
          <div className="absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-2xl bg-white/95 p-3 shadow-lg backdrop-blur animate-slide-up">
            <span
              className="grid size-14 shrink-0 place-items-center rounded-xl bg-background text-3xl"
              aria-hidden
            >
              {product.emoji}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{product.name}</p>
              <p className="text-xs text-muted">{product.marketplace}</p>
              <p className="text-base font-bold text-brand tabular-nums">{product.price}</p>
            </div>
            {/* Sem anúncio cadastrado não há onde comprar: o cartão mostra só o preço. */}
            {product.url && (
              <a
                href={product.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Comprar ${product.name} na ${product.marketplace} (abre em nova aba)`}
                className="bg-brand rounded-full px-4 py-2 text-sm font-semibold text-white"
              >
                Comprar
              </a>
            )}
          </div>
        )}

        {/* entrada na sala: o clique libera o áudio no navegador */}
        {!joined && (
          <div className="absolute inset-0 grid place-items-center bg-gradient-to-t from-black/70 via-black/20 to-transparent">
            <div className="mt-auto mb-10 flex flex-col items-center gap-3 px-6 text-center text-white">
              <p className="text-lg font-semibold">Converse ao vivo com {first}</p>
              <button
                type="button"
                onClick={join}
                disabled={!ready}
                className="bg-brand rounded-full px-7 py-3 text-base font-semibold text-white shadow-lg disabled:opacity-60"
              >
                {ready ? "Entrar na sala 🔊" : "Preparando…"}
              </button>
              <p className="text-xs text-white/70">Use fone ou aumente o volume. Conteúdo gerado por IA.</p>
            </div>
          </div>
        )}
      </div>

      {/* Chat e vitrine */}
      <div className="flex min-h-[520px] flex-col gap-4">
        <div className="card-sheen flex min-h-0 flex-1 flex-col rounded-[28px] shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5">
          <div className="flex items-center justify-between border-b border-black/5 px-5 py-3">
            <h2 className="font-bold tracking-tight text-ink">Conversa</h2>
            <p className="text-xs text-muted">
              Suas perguntas e as respostas do avatar no chat ficam registradas para {first} auditar.
            </p>
          </div>
          <div
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
            }}
            role="log"
            aria-live="polite"
            aria-label="Conversa"
            aria-busy={busy}
            className="flex-1 space-y-2 overflow-y-auto px-5 py-4"
            style={{ maxHeight: 420 }}
          >
            {!joined && <p className="text-sm text-muted">Toque em “Entrar na sala” para começar.</p>}
            {lines.map((l) =>
              l.role === "system" ? (
                <p key={l.id} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {l.text}
                </p>
              ) : (
                <div key={l.id} className={l.role === "user" ? "flex justify-end" : "flex justify-start"}>
                  <div
                    className={
                      l.role === "user"
                        ? "bg-brand max-w-[85%] rounded-2xl rounded-br-md px-4 py-2 text-white"
                        : "max-w-[85%] rounded-2xl rounded-bl-md bg-white px-4 py-2 ring-1 ring-black/5"
                    }
                  >
                    {l.role === "assistant" && (
                      <p className="mb-0.5 text-[11px] font-semibold text-brand-2">{first} · avatar de IA</p>
                    )}
                    <p className="whitespace-pre-wrap text-[15px] leading-relaxed">
                      {l.text || (
                        <span className="animate-pulse text-muted">
                          <span className="sr-only">{first} está </span>digitando…
                        </span>
                      )}
                    </p>
                  </div>
                </div>
              ),
            )}
          </div>
          {joined && (
            <div className="flex flex-wrap gap-2 px-5 pb-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={busy}
                  onClick={() => void send(s)}
                  className="rounded-full bg-white px-3 py-1.5 text-xs ring-1 ring-black/10 hover:ring-brand-2 disabled:opacity-50"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <form
            className="flex items-center gap-2 border-t border-black/5 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!joined) join();
              void send(input);
            }}
          >
            {micSupported && (
              <button
                type="button"
                onClick={() => {
                  if (!joined) join();
                  listen();
                }}
                disabled={busy && !listening}
                aria-label={micLabel}
                title={micLabel}
                className={`grid size-11 shrink-0 place-items-center rounded-full ring-1 ring-black/10 ${
                  listening ? "bg-rose-500 text-white" : "bg-white"
                }`}
              >
                <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
                  <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
                </svg>
              </button>
            )}
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={MAX_MESSAGE_CHARS}
              placeholder={listening ? "Ouvindo…" : `Pergunte algo para ${first}`}
              aria-label={`Mensagem para ${first}`}
              className="min-w-0 flex-1 rounded-full border border-black/10 bg-white px-4 py-2.5 outline-none focus:border-brand-2"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="bg-brand shrink-0 rounded-full px-5 py-2.5 font-semibold text-white disabled:opacity-40"
            >
              Enviar
            </button>
          </form>
        </div>

        {products.length > 0 && (
          <div className="card-sheen rounded-[28px] p-4 shadow-[0_10px_40px_-20px_rgba(46,52,120,0.25)] ring-1 ring-black/5 sm:p-5">
            <h2 className="mb-3 font-bold tracking-tight text-ink">Vitrine da sala</h2>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {products.map((p) => (
                <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-white p-2.5 ring-1 ring-black/5">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-background text-2xl" aria-hidden>
                    {p.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                    <p className="truncate text-xs text-muted">
                      <span className="font-medium text-ink tabular-nums">{p.price}</span> · {p.marketplace}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`Perguntar sobre ${p.name}`}
                    onClick={() => {
                      if (!joined) join();
                      void send(`Me conta sobre ${p.name}`);
                    }}
                    className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-black/10 transition hover:ring-brand-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-2 disabled:opacity-50"
                  >
                    Perguntar
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-muted">
          {mode === "anam"
            ? "Avatar realista em tempo real, com voz em português."
            : "Voz do próprio aparelho, com legenda."}{" "}
          <Link href={`/avatares/${creator.id}`} className="font-semibold text-brand-2 underline decoration-brand-2/30 underline-offset-4 hover:decoration-brand-2">
            Contratar {first} para um vídeo
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
