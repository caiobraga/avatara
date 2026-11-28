"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { LiveAvatarLook } from "@/lib/looks";
import type { AvatarApi } from "./TalkingAvatar";

const TalkingAvatar = dynamic(() => import("./TalkingAvatar"), {
  ssr: false,
  loading: () => <StageLoading />,
});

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
  greeting: string;
  modelUrl: string;
  look: LiveAvatarLook;
  pitch: number;
  rate: number;
}

interface Line {
  role: "user" | "assistant" | "system";
  text: string;
  productId?: string;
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

function StageLoading() {
  return (
    <div className="grid h-full w-full place-items-center">
      <div className="flex flex-col items-center gap-3 text-sm text-white/80">
        <span className="size-10 animate-spin rounded-full border-2 border-white/30 border-t-white" />
        Preparando o avatar…
      </div>
    </div>
  );
}

export function LiveRoom({ creator, products }: { creator: RoomCreator; products: RoomProduct[] }) {
  const first = creator.name.split(" ")[0];
  const [api, setApi] = useState<AvatarApi | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [subtitle, setSubtitle] = useState("");
  const [product, setProduct] = useState<RoomProduct | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const conversationId = useRef<string | null>(null);
  const speakChain = useRef<Promise<void>>(Promise.resolve());
  const apiRef = useRef<AvatarApi | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Só no navegador: o servidor não sabe se há microfone.
  const micSupported = useSyncExternalStore(
    noopSubscribe,
    () => Boolean(getRecognition()),
    () => false,
  );
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [lines]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const onReady = useCallback((a: AvatarApi) => {
    apiRef.current = a;
    setApi(a);
  }, []);

  /** Fala em fila, frase a frase, com legenda. */
  const speak = useCallback((sentence: string) => {
    const text = sentence.trim();
    if (!text) return;
    speakChain.current = speakChain.current.then(async () => {
      setSubtitle(text);
      try {
        await apiRef.current?.say(text);
      } finally {
        setSubtitle((s) => (s === text ? "" : s));
      }
    });
  }, []);

  const join = useCallback(() => {
    apiRef.current?.unlock();
    setJoined(true);
    setLines([{ role: "assistant", text: creator.greeting }]);
    speak(creator.greeting);
  }, [creator.greeting, speak]);

  const send = useCallback(
    async (raw: string) => {
      const message = raw.trim().slice(0, 500);
      if (!message || busy) return;
      apiRef.current?.unlock();
      apiRef.current?.stop();
      speakChain.current = Promise.resolve();
      setSubtitle("");
      setInput("");
      setBusy(true);
      setLines((l) => [...l, { role: "user", text: message }, { role: "assistant", text: "" }]);

      const controller = new AbortController();
      abortRef.current = controller;
      let buffer = "";
      const flushSentences = (final: boolean) => {
        const re = /[^.!?…]+[.!?…]+(\s|$)/g;
        let consumed = 0;
        for (const m of buffer.matchAll(re)) {
          speak(m[0]);
          consumed = (m.index ?? 0) + m[0].length;
        }
        buffer = buffer.slice(consumed);
        if (final && buffer.trim()) {
          speak(buffer);
          buffer = "";
        }
      };
      const appendAssistant = (delta: string) =>
        setLines((l) => {
          const copy = [...l];
          const last = copy[copy.length - 1];
          copy[copy.length - 1] = { ...last, text: last.text + delta };
          return copy;
        });

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ creatorId: creator.id, conversationId: conversationId.current, message }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? "Não consegui responder agora.");
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let pending = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          pending += decoder.decode(value, { stream: true });
          const events = pending.split("\n\n");
          pending = events.pop() ?? "";
          for (const ev of events) {
            const line = ev.split("\n").find((x) => x.startsWith("data: "));
            if (!line) continue;
            const data = JSON.parse(line.slice(6));
            if (data.type === "meta") conversationId.current = data.conversationId;
            else if (data.type === "text") {
              buffer += data.delta;
              appendAssistant(data.delta);
              flushSentences(false);
            } else if (data.type === "product") {
              const p = products.find((x) => x.id === data.productId);
              if (p) {
                setProduct(p);
                setLines((l) => {
                  const copy = [...l];
                  copy[copy.length - 1] = { ...copy[copy.length - 1], productId: p.id };
                  return copy;
                });
              }
            } else if (data.type === "error") {
              throw new Error(data.message);
            }
          }
        }
        flushSentences(true);
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "Não consegui responder agora.";
        setLines((l) => {
          const copy = [...l];
          if (copy[copy.length - 1]?.role === "assistant" && !copy[copy.length - 1].text) copy.pop();
          return [...copy, { role: "system", text: msg }];
        });
      } finally {
        setBusy(false);
      }
    },
    [busy, creator.id, products, speak],
  );

  const listen = useCallback(() => {
    const Ctor = getRecognition();
    if (!Ctor || listening) return;
    apiRef.current?.unlock();
    const rec = new Ctor();
    rec.lang = "pt-BR";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const text = e.results[0]?.[0]?.transcript ?? "";
      if (text) void send(text);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  }, [listening, send]);

  const suggestions = [
    ...products.slice(0, 2).map((p) => `Me fala do ${shortName(p.name)}`),
    "Você é uma pessoa de verdade?",
  ];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,440px)_1fr]">
      {/* Palco vertical 9:16 */}
      <div
        className="relative mx-auto aspect-[9/16] w-full max-w-[440px] overflow-hidden rounded-[32px] shadow-[0_30px_80px_-30px_rgba(46,52,120,0.45)] ring-1 ring-black/5"
        style={{ background: `linear-gradient(170deg, ${creator.look.backdrop[0]}, ${creator.look.backdrop[1]})` }}
      >
        <div className="glass-blob animate-float absolute -right-16 top-24 size-48" aria-hidden />
        <div className="absolute inset-0">
          {avatarError ? (
            <div className="grid h-full place-items-center p-6 text-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
              <img src={creator.imageUrl} alt="" className="mx-auto h-3/4 object-contain" />
            </div>
          ) : (
            <TalkingAvatar
              modelUrl={creator.modelUrl}
              look={creator.look}
              pitch={creator.pitch}
              rate={creator.rate}
              onReady={onReady}
              onError={setAvatarError}
            />
          )}
        </div>

        {/* topo: criador e selos */}
        <div className="absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 rounded-full bg-black/45 py-1 pl-1 pr-3 text-white backdrop-blur">
            {/* eslint-disable-next-line @next/next/no-img-element -- retrato do avatar */}
            <img src={creator.imageUrl} alt="" className="size-8 rounded-full bg-white/20 object-cover object-top" />
            <div className="leading-tight">
              <p className="text-sm font-semibold">{creator.name}</p>
              <p className="text-[11px] text-white/70">{creator.handle}</p>
            </div>
            <span className="ml-1 flex items-center gap-1 rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide">
              <span className="size-1.5 animate-pulse rounded-full bg-white" /> ao vivo
            </span>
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
            <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-[#eef2ff] to-[#fdf2f8] text-3xl">
              {product.emoji}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{product.name}</p>
              <p className="text-xs text-muted">{product.marketplace}</p>
              <p className="text-base font-bold text-brand">{product.price}</p>
            </div>
            <a
              href={product.url ?? `/avatares/${creator.id}`}
              target={product.url ? "_blank" : undefined}
              rel="noopener noreferrer"
              className="bg-brand rounded-full px-4 py-2 text-sm font-semibold text-white"
            >
              Comprar
            </a>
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
                disabled={!api && !avatarError}
                className="bg-brand rounded-full px-7 py-3 text-base font-semibold text-white shadow-lg disabled:opacity-60"
              >
                {api || avatarError ? "Entrar na sala 🔊" : "Carregando avatar…"}
              </button>
              <p className="text-xs text-white/70">Use fone ou aumente o volume. Conteúdo gerado por IA.</p>
            </div>
          </div>
        )}
      </div>

      {/* Chat e vitrine */}
      <div className="flex min-h-[520px] flex-col gap-4">
        <div className="card-sheen flex min-h-0 flex-1 flex-col rounded-3xl ring-1 ring-black/5">
          <div className="flex items-center justify-between border-b border-black/5 px-5 py-3">
            <p className="font-semibold">Conversa</p>
            <p className="text-xs text-muted">Tudo o que o avatar diz fica registrado para {first} auditar.</p>
          </div>
          <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-5 py-4" style={{ maxHeight: 420 }}>
            {!joined && <p className="text-sm text-muted">Toque em “Entrar na sala” para começar.</p>}
            {lines.map((l, i) =>
              l.role === "system" ? (
                <p key={i} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  {l.text}
                </p>
              ) : (
                <div key={i} className={l.role === "user" ? "flex justify-end" : "flex justify-start"}>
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
                      {l.text || <span className="animate-pulse text-muted">digitando…</span>}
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
                disabled={busy}
                aria-label="Falar com o microfone"
                title="Falar com o microfone"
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
              maxLength={500}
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
          <div className="rounded-3xl bg-white p-4 ring-1 ring-black/5">
            <p className="mb-3 text-sm font-semibold">Vitrine da sala</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {products.map((p) => (
                <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-background p-2.5">
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white text-2xl">{p.emoji}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{p.name}</p>
                    <p className="text-xs text-muted">
                      {p.price} · {p.marketplace}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!joined) join();
                      void send(`Me conta sobre o ${p.name}`);
                    }}
                    className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-black/10 hover:bg-white disabled:opacity-50"
                  >
                    Perguntar
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-muted">
          Avatar 3D com leitura labial em português, rodando no seu navegador. Voz do próprio aparelho.{" "}
          <Link href={`/avatares/${creator.id}`} className="underline">
            Contratar {first} para um vídeo
          </Link>
          .
        </p>
      </div>
    </div>
  );
}
