"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Palcos da sala ao vivo. Os dois expõem a mesma interface (StageApi):
 * - AnamStage: avatar realista em tempo real (Anam, WebRTC). O texto do Claude
 *   entra em streaming e sai como fala com boca sincronizada.
 * - VoiceStage: reserva. Vídeo parado (ou retrato) da mesma pessoa, voz do
 *   próprio aparelho e legenda. Usado sem chave, sem créditos ou se a conexão cair.
 */

export interface StageTurn {
  push(delta: string): void;
  end(): void;
}

export interface StageApi {
  /** Chame dentro de um clique: abre a sessão de vídeo ou libera o áudio. */
  start(): Promise<void>;
  /** Uma resposta do avatar: texto em pedaços, na ordem. */
  beginTurn(): StageTurn;
  /** Para de falar agora (o visitante mandou outra pergunta). */
  interrupt(): void;
}

export interface StageProps {
  creatorId: string;
  posterUrl: string;
  /** Texto alternativo do retrato (ex.: "Avatar de IA de Lu Beleza"): é o conteúdo do palco antes do vídeo. */
  posterAlt: string;
  idleVideoUrl: string | null;
  onReady: (api: StageApi) => void;
  onSubtitle: (text: string) => void;
  onSpeaking?: (speaking: boolean) => void;
}

/** A voz do aparelho precisa saber o gênero e o tom da persona. */
export type VoiceStageProps = StageProps & { gender: "F" | "M"; pitch: number; rate: number };

// ---------------------------------------------------------------- Anam

const IDLE_STOP_MS = 90_000;

export interface AnamStageProps extends StageProps {
  onFallback: (reason: string) => void;
  /**
   * Gravação: a sessão fica aberta com a aba escondida e sem o desligamento por
   * inatividade (quem grava a tela está em outra janela). Quem usa encerra desmontando o palco.
   */
  keepAlive?: boolean;
  /** O áudio da fala do avatar, para a gravação misturar no vídeo. */
  onAudioStream?: (stream: MediaStream) => void;
}

export function AnamStage(props: AnamStageProps) {
  const { creatorId, posterUrl, posterAlt, idleVideoUrl, onReady, onSubtitle, onFallback, onSpeaking } = props;
  const { keepAlive = false, onAudioStream } = props;
  const videoId = `anam-video-${creatorId}`;
  const [live, setLive] = useState(false);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    type Client = import("@anam-ai/js-sdk").AnamClient;
    let client: Client | null = null;
    let starting: Promise<void> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    /** Geração da sessão: stopSession a avança, e uma abertura antiga se descarta sozinha. */
    let epoch = 0;
    const spoken = new Map<string, string>();

    const touch = () => {
      clearTimeout(idleTimer);
      if (keepAlive) return;
      idleTimer = setTimeout(() => void stopSession(), IDLE_STOP_MS);
    };

    async function stopSession() {
      epoch++;
      clearTimeout(idleTimer);
      const c = client;
      client = null;
      starting = null;
      setLive(false);
      onSpeaking?.(false);
      if (c) await c.stopStreaming().catch(() => {});
    }

    async function openSession() {
      const mine = epoch;
      setConnecting(true);
      try {
        const res = await fetch("/api/avatar/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ creatorId }),
        });
        const data = (await res.json().catch(() => ({}))) as { sessionToken?: string; error?: string };
        if (!res.ok || !data.sessionToken) throw new Error(data.error ?? "sem sessão");
        const { createClient, AnamEvent, MessageRole } = await import("@anam-ai/js-sdk");
        // A aba saiu de vista (ou o palco da tela) enquanto o token chegava: não abre.
        if (disposed || mine !== epoch) return;
        const c = createClient(data.sessionToken, { disableInputAudio: true });
        c.addListener(AnamEvent.VIDEO_PLAY_STARTED, () => {
          if (mine === epoch) setLive(true);
        });
        c.addListener(AnamEvent.AUDIO_STREAM_STARTED, (stream) => {
          if (mine === epoch) onAudioStream?.(stream);
        });
        c.addListener(AnamEvent.MESSAGE_STREAM_EVENT_RECEIVED, (ev) => {
          if (ev.role !== MessageRole.PERSONA) return;
          const text = (spoken.get(ev.id) ?? "") + ev.content;
          spoken.set(ev.id, text);
          onSubtitle(text.slice(-140));
          onSpeaking?.(!ev.endOfSpeech && !ev.interrupted);
          if (ev.endOfSpeech || ev.interrupted) setTimeout(() => onSubtitle(""), 1800);
        });
        c.addListener(AnamEvent.CONNECTION_CLOSED, (reason) => {
          // Sessão velha, já encerrada por stopSession: não apaga o vídeo da nova.
          if (mine !== epoch) return;
          setLive(false);
          if (client === c) {
            client = null;
            starting = null;
          }
          // Fechamento normal (inatividade, fim da sessão): reabre na próxima pergunta.
          // A queda avisa antes do fim da fala, para a sala repetir na voz o que estava sendo dito.
          if (!disposed && !String(reason).endsWith("NORMAL")) onFallback("A conexão de vídeo caiu.");
          onSpeaking?.(false);
        });
        await c.streamToVideoElement(videoId);
        // O palco saiu da tela (ou a aba foi escondida) durante a conexão: fecha já a sessão paga.
        if (disposed || mine !== epoch) {
          await c.stopStreaming().catch(() => {});
          return;
        }
        client = c;
        touch();
      } catch (err) {
        if (!disposed && mine === epoch) onFallback(err instanceof Error ? err.message : "Não deu para abrir o vídeo ao vivo.");
        throw err;
      } finally {
        setConnecting(false);
      }
    }

    const ensure = () => {
      if (client) return Promise.resolve();
      starting ??= openSession();
      return starting;
    };

    const onHidden = () => {
      if (!keepAlive && document.visibilityState === "hidden") void stopSession();
    };
    document.addEventListener("visibilitychange", onHidden);

    onReady({
      start: ensure,
      beginTurn() {
        touch();
        let chain: Promise<unknown> = ensure().catch(() => undefined);
        let stream: ReturnType<Client["createTalkMessageStream"]> | null = null;
        const getStream = () => {
          if (!stream && client) stream = client.createTalkMessageStream();
          return stream;
        };
        return {
          push(delta) {
            chain = chain
              .then(() => {
                const s = getStream();
                return s?.isActive() ? s.streamMessageChunk(delta, false) : undefined;
              })
              .catch(() => undefined);
          },
          end() {
            chain = chain
              .then(() => {
                const s = getStream();
                return s?.isActive() ? s.endMessage() : undefined;
              })
              .catch(() => undefined);
          },
        };
      },
      interrupt() {
        client?.interruptPersona();
      },
    });

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onHidden);
      void stopSession();
    };
  }, [creatorId, videoId, onReady, onSubtitle, onFallback, onSpeaking, keepAlive, onAudioStream]);

  return (
    <div className="absolute inset-0">
      <IdleVisual posterUrl={posterUrl} posterAlt={posterAlt} idleVideoUrl={idleVideoUrl} hidden={live} />
      <video
        id={videoId}
        autoPlay
        playsInline
        className={`absolute inset-0 size-full object-cover transition-opacity duration-700 ${live ? "opacity-100" : "opacity-0"}`}
      />
      {connecting && (
        <div className="absolute inset-x-0 top-16 flex justify-center">
          <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-medium text-white backdrop-blur">
            Conectando o vídeo ao vivo…
          </span>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Reserva: voz do aparelho

const FEMALE = [/Francisca/i, /Thalita/i, /Google português do Brasil/i, /Luciana/i, /Fernanda/i, /Maria/i, /Flo\b/i, /Sandy/i, /Shelley/i];
const MALE = [/Antonio/i, /Daniel/i, /Felipe/i, /Cadu/i, /Reed/i, /Eddy/i];
const NOVELTY = /Grandma|Grandpa|Rocko/i;

async function pickVoice(gender: "F" | "M"): Promise<SpeechSynthesisVoice | undefined> {
  if (typeof speechSynthesis === "undefined") return undefined;
  let vs = speechSynthesis.getVoices();
  for (let i = 0; !vs.length && i < 20; i++) {
    await new Promise((r) => setTimeout(r, 100));
    vs = speechSynthesis.getVoices();
  }
  const pt = vs.filter((v) => v.lang.replace("_", "-").toLowerCase() === "pt-br" && !NOVELTY.test(v.name));
  for (const re of gender === "M" ? MALE : FEMALE) {
    const hit = pt.find((v) => re.test(v.name));
    if (hit) return hit;
  }
  return pt[0];
}

export function VoiceStage(props: VoiceStageProps) {
  const { posterUrl, posterAlt, idleVideoUrl, gender, pitch, rate, onReady, onSubtitle, onSpeaking } = props;
  const voiceRef = useRef<SpeechSynthesisVoice | undefined>(undefined);
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    // Cada interrupção abre uma geração nova: frases enfileiradas de uma
    // geração antiga não falam mais, mesmo que a cadeia antiga ainda ande.
    let gen = 0;
    let chain: Promise<void> = Promise.resolve();
    const live: SpeechSynthesisUtterance[] = []; // o Chrome perde o onend se a fala for coletada
    // A fala espera a voz carregar (até 2 s), senão a primeira frase sai só como legenda.
    const voiceReady = pickVoice(gender).then((v) => {
      voiceRef.current = v;
    });

    const say = (sentence: string, g: number) =>
      new Promise<void>((resolve) => {
        const text = sentence.trim();
        if (!text || g !== gen) return resolve();
        onSubtitle(text);
        if (typeof speechSynthesis === "undefined" || !voiceRef.current) {
          setTimeout(resolve, Math.min(6000, 400 + text.length * 55)); // só legenda
          return;
        }
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "pt-BR";
        u.voice = voiceRef.current;
        u.pitch = pitch;
        u.rate = rate;
        live.push(u);
        const done = () => {
          live.splice(live.indexOf(u), 1);
          resolve();
        };
        u.onend = done;
        u.onerror = done;
        speechSynthesis.speak(u);
      });

    const enqueue = (sentence: string) => {
      const g = gen;
      chain = chain.then(async () => {
        if (g !== gen) return;
        await voiceReady;
        if (g !== gen) return;
        setSpeaking(true);
        onSpeaking?.(true);
        await say(sentence, g);
      });
      const mine = chain;
      void mine.then(() => {
        if (chain === mine) {
          setSpeaking(false);
          onSpeaking?.(false);
          setTimeout(() => chain === mine && onSubtitle(""), 1200);
        }
      });
    };

    onReady({
      async start() {
        if (typeof speechSynthesis !== "undefined") {
          speechSynthesis.cancel();
          speechSynthesis.speak(new SpeechSynthesisUtterance("")); // libera a voz no iOS
        }
      },
      beginTurn() {
        let buffer = "";
        const flush = (final: boolean) => {
          const re = /[^.!?…]+[.!?…]+(\s|$)/g;
          let used = 0;
          for (const m of buffer.matchAll(re)) {
            enqueue(m[0]);
            used = (m.index ?? 0) + m[0].length;
          }
          buffer = buffer.slice(used);
          if (final && buffer.trim()) {
            enqueue(buffer);
            buffer = "";
          }
        };
        return {
          push(delta) {
            buffer += delta;
            flush(false);
          },
          end() {
            flush(true);
          },
        };
      },
      interrupt() {
        gen++;
        chain = Promise.resolve();
        if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
        setSpeaking(false);
        onSpeaking?.(false);
        onSubtitle("");
      },
    });

    return () => {
      gen++;
      if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    };
  }, [gender, pitch, rate, onReady, onSubtitle, onSpeaking]);

  return (
    <div className="absolute inset-0">
      <IdleVisual posterUrl={posterUrl} posterAlt={posterAlt} idleVideoUrl={idleVideoUrl} hidden={false} />
      {speaking && (
        <div className="absolute inset-x-0 top-16 flex justify-center" aria-hidden>
          <span className="flex h-6 items-end gap-0.5 rounded-full bg-black/45 px-3 py-1 backdrop-blur">
            {[0, 1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className="w-1 animate-pulse rounded-full bg-white"
                style={{ height: `${8 + ((i * 7) % 12)}px`, animationDelay: `${i * 120}ms` }}
              />
            ))}
          </span>
        </div>
      )}
    </div>
  );
}

/** Vídeo parado da mesma pessoa (ou o retrato), enquanto o ao vivo não está no ar. */
function IdleVisual({
  posterUrl,
  posterAlt,
  idleVideoUrl,
  hidden,
}: {
  posterUrl: string;
  posterAlt: string;
  idleVideoUrl: string | null;
  hidden: boolean;
}) {
  return (
    <div className={`absolute inset-0 transition-opacity duration-700 ${hidden ? "opacity-0" : "opacity-100"}`}>
      {idleVideoUrl ? (
        <video
          src={idleVideoUrl}
          poster={posterUrl}
          autoPlay
          muted
          loop
          playsInline
          aria-label={posterAlt}
          className="size-full object-cover"
        />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- retrato do avatar
        <img src={posterUrl} alt={posterAlt} className="animate-breathe size-full object-cover object-top" />
      )}
    </div>
  );
}
