"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnamStage, VoiceStage, type StageApi } from "@/components/live/stages";
import { backdropStyle } from "@/components/ui";
import {
  DEFAULT_BUBBLE,
  formatClock,
  pickFormat,
  recordingFileName,
  speechTimeoutMs,
  splitScript,
  type BubbleShape,
  type BubbleSize,
  type Corner,
} from "@/lib/presentation";
import { PresentationCompositor, type AvatarFrame } from "./compositor";

/**
 * Grava uma apresentação: a tela que a pessoa compartilha, com o avatar dela por
 * cima falando o roteiro (voz da Anam), num único arquivo. Tudo acontece no
 * navegador; o vídeo não sai do aparelho até a pessoa baixar.
 */

export interface RecorderCreator {
  id: string;
  name: string;
  imageUrl: string;
  idleVideoUrl: string | null;
  gender: "F" | "M";
  backdrop: [string, string];
  pitch: number;
  rate: number;
  /** Tem vídeo realista ao vivo (Anam): sem ele, o avatar aparece em foto e sem voz na gravação. */
  realtime: boolean;
}

type Phase = "setup" | "starting" | "countdown" | "recording" | "saving" | "done";

interface Result {
  url: string;
  name: string;
  size: number;
  type: string;
}

/** A Anam encerra a sessão em 5 min (lib/anam.ts): a gravação para um pouco antes. */
const ANAM_SESSION_MS = 300_000;
const STOP_MARGIN_MS = 8_000;
const CORNERS: { value: Corner; label: string }[] = [
  { value: "top-left", label: "↖ Em cima, à esquerda" },
  { value: "top-right", label: "↗ Em cima, à direita" },
  { value: "bottom-left", label: "↙ Embaixo, à esquerda" },
  { value: "bottom-right", label: "↘ Embaixo, à direita" },
];
const SIZES: { value: BubbleSize; label: string }[] = [
  { value: "S", label: "Pequeno" },
  { value: "M", label: "Médio" },
  { value: "L", label: "Grande" },
];
const SHAPES: { value: BubbleShape; label: string }[] = [
  { value: "rect", label: "Retângulo" },
  { value: "circle", label: "Círculo" },
];

// Tipos mínimos da janela flutuante do Chrome (Document Picture-in-Picture), fora do lib.dom.
interface DocumentPip {
  requestWindow(opts: { width: number; height: number }): Promise<Window>;
}
function getDocumentPip(): DocumentPip | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { documentPictureInPicture?: DocumentPip }).documentPictureInPicture ?? null;
}

const noopSubscribe = () => () => {};

function browserSupport(): string | null {
  if (typeof window === "undefined") return null;
  if (!navigator.mediaDevices?.getDisplayMedia) return "Este navegador não grava a tela. Use o Chrome ou o Edge no computador.";
  if (typeof MediaRecorder === "undefined") return "Este navegador não grava vídeo. Use o Chrome ou o Edge no computador.";
  if (!pickFormat((m) => MediaRecorder.isTypeSupported(m))) return "Este navegador não grava em MP4 nem em WebM.";
  return null;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

export function PresentationRecorder({ creator, firstName }: { creator: RecorderCreator; firstName: string }) {
  const [phase, setPhase] = useState<Phase>("setup");
  const [mode, setMode] = useState<"anam" | "voice">(creator.realtime ? "anam" : "voice");
  const [stageKey, setStageKey] = useState(0);
  const [script, setScript] = useState(
    `Oi! Eu sou ${firstName}, e neste vídeo vou te mostrar como isso funciona.\n\n` +
      "Aqui na tela você vê o primeiro passo. Troque estes parágrafos pelo seu roteiro: cada um é um trecho da fala.\n\n" +
      "Obrigado por assistir! Até a próxima.",
  );
  const [auto, setAuto] = useState(true);
  const [pauseSec, setPauseSec] = useState(2);
  const [corner, setCorner] = useState<Corner>(DEFAULT_BUBBLE.corner);
  const [size, setSize] = useState<BubbleSize>(DEFAULT_BUBBLE.size);
  const [shape, setShape] = useState<BubbleShape>(DEFAULT_BUBBLE.shape);
  const [subtitles, setSubtitles] = useState(true);
  const [screenAudio, setScreenAudio] = useState(false);
  const [useMic, setUseMic] = useState(false);
  const [stopAtEnd, setStopAtEnd] = useState(true);

  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [countdown, setCountdown] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [current, setCurrent] = useState(-1);
  const [waitingNext, setWaitingNext] = useState(false);
  const [scriptDone, setScriptDone] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [pipWin, setPipWin] = useState<Window | null>(null);

  const apiRef = useRef<StageApi | null>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const compRef = useRef<PresentationCompositor | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const avatarAudioRef = useRef<MediaStream | null>(null);
  const posterRef = useRef<HTMLImageElement | null>(null);
  const subtitleRef = useRef("");
  const subtitlesOnRef = useRef(subtitles);
  const runRef = useRef(0);
  const nextRef = useRef<(() => void) | null>(null);
  const speechRef = useRef<{ started: boolean; ended: boolean } | null>(null);
  const phaseRef = useRef<Phase>("setup");
  const resultRef = useRef<Result | null>(null);
  const pipRef = useRef<Window | null>(null);

  const parts = splitScript(script);
  const unsupported = useSyncExternalStore(noopSubscribe, browserSupport, () => null);
  const pipSupported = useSyncExternalStore(noopSubscribe, () => Boolean(getDocumentPip()), () => false);

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };
  const notice = useCallback((text: string) => setNotices((n) => (n.includes(text) ? n : [...n, text])), []);

  useEffect(() => {
    subtitlesOnRef.current = subtitles;
  }, [subtitles]);
  useEffect(() => {
    if (compRef.current) compRef.current.bubble = { corner, size, shape };
  }, [corner, size, shape]);

  // O retrato entra no vídeo só se puder ser lido pelo canvas (CORS); senão ficam as iniciais.
  useEffect(() => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      posterRef.current = img;
    };
    img.src = creator.imageUrl;
    return () => {
      img.onload = null;
    };
  }, [creator.imageUrl]);

  const onReady = useCallback((api: StageApi) => {
    apiRef.current = api;
  }, []);
  const onSubtitle = useCallback((text: string) => {
    subtitleRef.current = text;
  }, []);
  const onSpeaking = useCallback((on: boolean) => {
    const sp = speechRef.current;
    if (!sp) return;
    if (on) sp.started = true;
    else if (sp.started) sp.ended = true;
  }, []);
  const onAudioStream = useCallback((stream: MediaStream) => {
    avatarAudioRef.current = stream;
    compRef.current?.addAudio(stream);
  }, []);
  const onFallback = useCallback(
    (reason: string) => {
      console.warn("avatar ao vivo indisponível:", reason);
      setMode("voice");
      notice(
        phaseRef.current === "setup"
          ? "O vídeo ao vivo do avatar não abriu: a gravação sai com a foto e a legenda, sem a voz."
          : "O vídeo ao vivo do avatar caiu: o resto da gravação sai com a foto e a legenda, sem a voz.",
      );
    },
    [notice],
  );

  /** O que desenhar no lugar do avatar: o vídeo ao vivo, senão o retrato. */
  const avatarFrame = useCallback((): AvatarFrame => {
    const live = stageBoxRef.current?.querySelector<HTMLVideoElement>('video[id^="anam-video-"]');
    const stream = live?.srcObject as MediaStream | null | undefined;
    if (live && live.videoWidth && stream?.getVideoTracks().some((t) => t.readyState === "live")) {
      return { source: live, width: live.videoWidth, height: live.videoHeight };
    }
    const img = posterRef.current;
    if (img?.naturalWidth) return { source: img, width: img.naturalWidth, height: img.naturalHeight };
    return { source: null, width: 0, height: 0 };
  }, []);

  const releaseMedia = useCallback(() => {
    compRef.current?.dispose();
    compRef.current = null;
    streamsRef.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streamsRef.current = [];
    pipRef.current?.close();
    pipRef.current = null;
    setPipWin(null);
    previewRef.current?.replaceChildren();
  }, []);

  const finish = useCallback(async () => {
    const p = phaseRef.current;
    if (p !== "starting" && p !== "countdown" && p !== "recording") return;
    runRef.current++;
    nextRef.current?.();
    apiRef.current?.interrupt();
    go("saving");
    const comp = compRef.current;
    const blob = comp ? await comp.stop() : null;
    releaseMedia();
    // Remonta o palco: encerra a sessão paga da Anam e volta ao retrato.
    setStageKey((k) => k + 1);
    setMode(creator.realtime ? "anam" : "voice");
    speechRef.current = null;
    subtitleRef.current = "";
    setWaitingNext(false);
    if (blob && blob.size > 0) {
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const r = { url: URL.createObjectURL(blob), name: recordingFileName(creator.name, new Date(), ext), size: blob.size, type: blob.type };
      resultRef.current = r;
      setResult(r);
      go("done");
    } else {
      setError(p === "recording" ? "A gravação saiu vazia. Tente de novo." : null);
      go("setup");
    }
  }, [creator.name, creator.realtime, releaseMedia]);

  /** Fala um trecho e espera o fim (ou o teto de tempo, se a fala não avisar). */
  const speak = useCallback(async (text: string, alive: () => boolean) => {
    const api = apiRef.current;
    const comp = compRef.current;
    if (!api || !comp) return;
    const sp = { started: false, ended: false };
    speechRef.current = sp;
    const turn = api.beginTurn();
    turn.push(text);
    turn.end();
    const t0 = performance.now();
    await new Promise<void>((resolve) => {
      const off = comp.clock.onTick(() => {
        const age = performance.now() - t0;
        if (!alive() || sp.ended || (!sp.started && age > 12_000) || age > speechTimeoutMs(text)) {
          off();
          resolve();
        }
      });
    });
    if (speechRef.current === sp) speechRef.current = null;
  }, []);

  const runScript = useCallback(
    async (items: string[], run: number, opts: { auto: boolean; pauseMs: number; stopAtEnd: boolean }) => {
      const comp = compRef.current;
      if (!comp) return;
      const alive = () => runRef.current === run;
      for (let i = 0; i < items.length; i++) {
        if (!alive()) return;
        if (!opts.auto) {
          setWaitingNext(true);
          await new Promise<void>((resolve) => {
            nextRef.current = resolve;
          });
          nextRef.current = null;
          setWaitingNext(false);
        } else {
          await comp.clock.sleep(i === 0 ? 600 : opts.pauseMs, () => !alive());
        }
        if (!alive()) return;
        setCurrent(i);
        await speak(items[i], alive);
      }
      if (!alive()) return;
      setScriptDone(true);
      if (opts.stopAtEnd) {
        await comp.clock.sleep(1500, () => !alive());
        if (alive()) void finish();
      }
    },
    [finish, speak],
  );

  const start = useCallback(async () => {
    if (phaseRef.current !== "setup") return;
    setError(null);
    setNotices([]);
    const items = splitScript(script);
    if (!items.length) {
      setError("Escreva o roteiro: cada parágrafo vira um trecho da fala do avatar.");
      return;
    }
    const format = pickFormat((m) => MediaRecorder.isTypeSupported(m));
    if (!format) {
      setError("Este navegador não grava em MP4 nem em WebM.");
      return;
    }

    // Primeiro, ainda dentro do clique: o navegador só abre a escolha da tela com um clique recente.
    let screen: MediaStream;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: screenAudio,
        // Opções do Chrome (ignoradas pelos outros navegadores).
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        systemAudio: screenAudio ? "include" : "exclude",
      } as DisplayMediaStreamOptions);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      setError(
        name === "NotAllowedError"
          ? "A gravação da tela não foi liberada. No Mac, libere o navegador em Ajustes do Sistema → Privacidade e Segurança → Gravação de Tela e Áudio do Sistema, reabra o navegador e tente de novo."
          : "Não deu para começar a gravar a tela.",
      );
      return;
    }
    streamsRef.current = [screen];
    go("starting");
    setResult((r) => {
      if (r) URL.revokeObjectURL(r.url);
      return null;
    });
    resultRef.current = null;
    setCurrent(-1);
    setScriptDone(false);
    setElapsed(0);

    let mic: MediaStream | null = null;
    if (useMic) {
      try {
        // Sem resposta em 10 s (aviso de permissão esquecido aberto), segue sem o microfone.
        let late = false;
        const asked = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        // Liberado depois do prazo: solta o microfone, que a gravação já seguiu sem ele.
        void asked.then(
          (s) => late && s.getTracks().forEach((t) => t.stop()),
          () => undefined,
        );
        mic = await Promise.race([
          asked,
          new Promise<never>((_, reject) =>
            setTimeout(() => {
              late = true;
              reject(new Error("timeout"));
            }, 10_000),
          ),
        ]);
        streamsRef.current.push(mic);
      } catch {
        notice("O microfone não foi liberado: a gravação segue sem ele.");
      }
    }

    let comp: PresentationCompositor;
    try {
      comp = new PresentationCompositor({
        screen,
        format,
        bubble: { corner, size, shape },
        avatar: avatarFrame,
        subtitle: () => (subtitlesOnRef.current ? subtitleRef.current : ""),
        initials: initials(creator.name),
        backdrop: creator.backdrop,
        label: "✦ Avatar de IA",
      });
    } catch (err) {
      releaseMedia();
      setError(err instanceof Error ? err.message : "Não deu para preparar a gravação.");
      go("setup");
      return;
    }
    compRef.current = comp;
    comp.canvas.className = "block h-auto w-full";
    previewRef.current?.replaceChildren(comp.canvas);
    if (avatarAudioRef.current) comp.addAudio(avatarAudioRef.current);
    if (mic) comp.addAudio(mic);
    // A pessoa clicou em "Parar de compartilhar" na barra do navegador: fecha o arquivo.
    screen.getVideoTracks()[0]?.addEventListener("ended", () => void finish());

    const run = ++runRef.current;
    const alive = () => runRef.current === run;
    const sessionStart = performance.now();
    // Abre o vídeo ao vivo (ou libera a voz do aparelho) e espera o primeiro quadro (até 20 s).
    // Se o vídeo não abrir, a gravação segue com o retrato.
    await apiRef.current?.start().catch(() => undefined);
    if (creator.realtime) {
      const t0 = performance.now();
      await new Promise<void>((resolve) => {
        const off = comp.clock.onTick(() => {
          if (!alive() || avatarFrame().source instanceof HTMLVideoElement || performance.now() - t0 > 20_000) {
            off();
            resolve();
          }
        });
      });
    }
    if (!alive()) return;

    go("countdown");
    for (const n of [3, 2, 1]) {
      comp.overlay = String(n);
      setCountdown(n);
      await comp.clock.sleep(1000, () => !alive());
      if (!alive()) return;
    }
    comp.overlay = null;
    setCountdown(0);

    comp.start();
    go("recording");
    const recStart = performance.now();
    let lastSecond = -1;
    comp.clock.onTick(() => {
      const now = performance.now();
      const sec = Math.floor((now - recStart) / 1000);
      if (sec !== lastSecond) {
        lastSecond = sec;
        setElapsed(now - recStart);
      }
      if (creator.realtime && phaseRef.current === "recording" && now - sessionStart > ANAM_SESSION_MS - STOP_MARGIN_MS) {
        notice("A gravação parou em 5 minutos, o tempo máximo de uma sessão do avatar ao vivo.");
        void finish();
      }
    });
    void runScript(items, run, { auto, pauseMs: pauseSec * 1000, stopAtEnd });
  }, [
    auto,
    avatarFrame,
    corner,
    creator.backdrop,
    creator.name,
    creator.realtime,
    finish,
    notice,
    pauseSec,
    releaseMedia,
    runScript,
    screenAudio,
    script,
    shape,
    size,
    stopAtEnd,
    useMic,
  ]);

  const next = useCallback(() => nextRef.current?.(), []);

  const openFloating = useCallback(async () => {
    const dpip = getDocumentPip();
    if (!dpip || pipRef.current) return;
    try {
      const w = await dpip.requestWindow({ width: 300, height: 170 });
      w.document.title = "Gravação";
      Object.assign(w.document.body.style, { margin: "0", fontFamily: "system-ui, sans-serif", background: "#0c0d14", color: "#fff" });
      w.addEventListener("pagehide", () => {
        pipRef.current = null;
        setPipWin(null);
      });
      w.addEventListener("keydown", (e) => {
        if (e.key === " " || e.key === "ArrowRight") {
          e.preventDefault();
          nextRef.current?.();
        }
      });
      pipRef.current = w;
      setPipWin(w);
    } catch {
      notice("Não deu para abrir os controles flutuantes.");
    }
  }, [notice]);

  // Espaço ou → falam o próximo trecho no modo manual (fora dos campos de texto).
  useEffect(() => {
    if (phase !== "recording" || auto) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT") return;
      if (e.key === " " || e.key === "ArrowRight") {
        e.preventDefault();
        nextRef.current?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, auto]);

  // Saiu da página: solta a tela, o microfone, a sessão e o arquivo.
  useEffect(
    () => () => {
      runRef.current++;
      releaseMedia();
      if (resultRef.current) URL.revokeObjectURL(resultRef.current.url);
    },
    [releaseMedia],
  );

  const busy = phase !== "setup" && phase !== "done";
  const stageProps = {
    creatorId: creator.id,
    posterUrl: creator.imageUrl,
    posterAlt: `Avatar de IA de ${creator.name}`,
    idleVideoUrl: creator.idleVideoUrl,
    onReady,
    onSubtitle,
    onSpeaking,
  };
  const status =
    phase === "starting"
      ? creator.realtime
        ? "Ligando o avatar ao vivo…"
        : "Preparando…"
      : phase === "countdown"
        ? `Começa em ${countdown}…`
        : phase === "saving"
          ? "Salvando o vídeo…"
          : phase === "recording"
            ? scriptDone
              ? "O roteiro acabou. Pare quando quiser."
              : waitingNext
                ? `Pronto para o trecho ${current + 2} de ${parts.length}`
                : current >= 0
                  ? `Falando o trecho ${current + 1} de ${parts.length}`
                  : "Gravando…"
            : "";

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-4">
        {/* Prévia do vídeo final (a tela com o avatar por cima) */}
        <div className="overflow-hidden rounded-3xl bg-ink ring-1 ring-black/10">
          {phase === "done" && result ? (
            <video src={result.url} controls playsInline className="block h-auto w-full" />
          ) : (
            <div className="relative aspect-video">
              <div ref={previewRef} className="absolute inset-0 flex items-center [&>canvas]:max-h-full" />
              {!busy && (
                <div className="absolute inset-0 grid place-items-center p-6 text-center text-white/80">
                  <div className="max-w-md space-y-2">
                    <p className="text-lg font-semibold text-white">A prévia do vídeo aparece aqui</p>
                    <p className="text-sm">
                      Ao começar, escolha a tela ou a janela que quer mostrar. O avatar entra no canto que você
                      escolher e fala o roteiro, trecho por trecho.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Controles */}
        <div className="flex flex-wrap items-center gap-3">
          {!busy && (
            <button
              type="button"
              onClick={() => void start()}
              disabled={Boolean(unsupported) || parts.length === 0}
              className="bg-brand rounded-full px-6 py-3 font-semibold text-white shadow-lg disabled:opacity-50"
            >
              {phase === "done" ? "● Gravar de novo" : "● Começar a gravar"}
            </button>
          )}
          {busy && (
            <>
              <span className="flex items-center gap-2 rounded-full bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white">
                <span className={`size-2 rounded-full bg-white ${phase === "recording" ? "animate-pulse" : "opacity-50"}`} />
                {phase === "recording" ? formatClock(elapsed) : "—:—"}
              </span>
              {phase === "recording" && !auto && (
                <button
                  type="button"
                  onClick={next}
                  disabled={!waitingNext}
                  className="rounded-full bg-white px-5 py-2.5 font-semibold ring-1 ring-black/10 disabled:opacity-50"
                >
                  ▶ Próximo trecho
                </button>
              )}
              <button
                type="button"
                onClick={() => void finish()}
                disabled={phase === "saving"}
                className="rounded-full bg-ink px-5 py-2.5 font-semibold text-white disabled:opacity-50"
              >
                ■ Parar e salvar
              </button>
              {pipSupported && phase === "recording" && !pipWin && (
                <button
                  type="button"
                  onClick={() => void openFloating()}
                  className="rounded-full bg-white px-4 py-2.5 text-sm ring-1 ring-black/10"
                >
                  Controles flutuantes
                </button>
              )}
              <span className="text-sm text-muted" role="status">
                {status}
              </span>
            </>
          )}
          {phase === "done" && result && (
            <a
              href={result.url}
              download={result.name}
              className="rounded-full bg-ink px-6 py-3 font-semibold text-white"
            >
              ⬇ Baixar vídeo ({(result.size / 1024 / 1024).toFixed(1)} MB, {result.name.endsWith("mp4") ? "MP4" : "WebM"})
            </a>
          )}
        </div>

        {unsupported && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{unsupported}</p>}
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}
        {notices.map((n) => (
          <p key={n} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {n}
          </p>
        ))}

        {busy && parts.length > 0 && (
          <ol className="space-y-1.5 rounded-3xl bg-white p-4 text-sm ring-1 ring-black/5">
            {parts.map((p, i) => (
              <li
                key={i}
                className={`rounded-xl px-3 py-2 ${i === current ? "bg-brand-2/10 font-medium" : i < current ? "text-muted" : ""}`}
              >
                <span className="mr-2 text-xs text-muted">{i + 1}.</span>
                {p}
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Avatar e ajustes */}
      <div className="space-y-4">
        <div className="flex gap-4">
          <div
            ref={stageBoxRef}
            className="relative aspect-[9/16] w-32 shrink-0 overflow-hidden rounded-2xl ring-1 ring-black/10"
            style={backdropStyle(creator.backdrop)}
          >
            {mode === "anam" ? (
              <AnamStage
                key={`anam-${stageKey}`}
                {...stageProps}
                keepAlive
                onFallback={onFallback}
                onAudioStream={onAudioStream}
              />
            ) : (
              <VoiceStage
                key={`voice-${stageKey}`}
                {...stageProps}
                gender={creator.gender}
                pitch={creator.pitch}
                rate={creator.rate}
              />
            )}
          </div>
          <div className="space-y-1 text-sm text-stone-600">
            <p className="font-semibold text-foreground">{creator.name}</p>
            <p>
              {creator.realtime
                ? "Avatar realista ao vivo, com uma voz padrão em português. Uma gravação vai até 5 minutos."
                : "Sem o vídeo ao vivo: o avatar entra com a foto e a legenda, sem voz."}
            </p>
            <p className="text-xs text-muted">O vídeo fica só no seu computador até você baixar.</p>
          </div>
        </div>

        <fieldset disabled={busy} className="space-y-4 rounded-3xl bg-white p-4 ring-1 ring-black/5 disabled:opacity-60">
          <label className="block space-y-1.5">
            <span className="text-sm font-semibold">Roteiro</span>
            <textarea
              value={script}
              onChange={(e) => setScript(e.target.value)}
              rows={8}
              maxLength={4000}
              className="w-full rounded-2xl border border-black/10 bg-background px-3 py-2 text-[15px] leading-relaxed outline-none focus:border-brand-2"
            />
            <span className="block text-xs text-muted">
              {parts.length} {parts.length === 1 ? "trecho" : "trechos"}. Deixe uma linha em branco entre um trecho e outro.
            </span>
          </label>

          <div className="space-y-1.5">
            <span className="text-sm font-semibold">Quando o avatar fala</span>
            <div className="grid gap-1.5 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" name="mode" checked={auto} onChange={() => setAuto(true)} />
                Sozinho, um trecho atrás do outro, com
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={pauseSec}
                  onChange={(e) => setPauseSec(Math.min(30, Math.max(0, Number(e.target.value) || 0)))}
                  aria-label="Segundos de pausa entre os trechos"
                  className="w-14 rounded-lg border border-black/10 px-2 py-0.5"
                />
                s de pausa
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="mode" checked={!auto} onChange={() => setAuto(false)} />
                Quando eu mandar (botão, espaço ou controles flutuantes)
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-sm font-semibold">Posição do avatar</span>
            <div className="grid grid-cols-2 gap-1.5">
              {CORNERS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setCorner(c.value)}
                  aria-pressed={corner === c.value}
                  className={`rounded-xl px-2 py-1.5 text-xs ring-1 ${corner === c.value ? "bg-ink text-white ring-ink" : "bg-white ring-black/10"}`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <Choice label="Tamanho" value={size} options={SIZES} onChange={setSize} />
            <Choice label="Formato" value={shape} options={SHAPES} onChange={setShape} />
          </div>

          <div className="grid gap-1.5 text-sm">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
              Legenda da fala no vídeo
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={stopAtEnd} onChange={(e) => setStopAtEnd(e.target.checked)} />
              Parar sozinho no fim do roteiro
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={screenAudio} onChange={(e) => setScreenAudio(e.target.checked)} />
              Gravar também o som da tela
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={useMic} onChange={(e) => setUseMic(e.target.checked)} />
              Gravar também o meu microfone
            </label>
          </div>
        </fieldset>

        <div className="space-y-1.5 rounded-3xl bg-stone-50 p-4 text-xs text-stone-600">
          <p className="font-semibold text-stone-700">Dicas</p>
          <p>
            Use o Chrome ou o Edge. No Mac, na primeira vez, libere o navegador em Ajustes do Sistema → Privacidade e
            Segurança → Gravação de Tela e Áudio do Sistema, e reabra o navegador.
          </p>
          <p>
            Grave uma janela ou a tela inteira e pode trocar de janela à vontade: a gravação continua com esta aba
            escondida. Para parar, volte aqui, use os controles flutuantes ou clique em “Parar de compartilhar”.
          </p>
          <p>Use fone: assim o microfone não pega a voz do avatar.</p>
        </div>
      </div>

      {pipWin &&
        createPortal(
          <FloatingControls
            elapsed={formatClock(elapsed)}
            status={status}
            manual={!auto}
            canNext={waitingNext}
            onNext={next}
            onStop={() => void finish()}
          />,
          pipWin.document.body,
        )}
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <span className="text-sm font-semibold">{label}</span>
      <div className="flex gap-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={value === o.value}
            className={`rounded-full px-3 py-1 text-xs ring-1 ${value === o.value ? "bg-ink text-white ring-ink" : "bg-white ring-black/10"}`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Janela pequena que fica por cima das outras (Chrome): para mandar o próximo trecho e parar sem voltar à aba. */
function FloatingControls(props: {
  elapsed: string;
  status: string;
  manual: boolean;
  canNext: boolean;
  onNext: () => void;
  onStop: () => void;
}) {
  const button = (bg: string, disabled = false): React.CSSProperties => ({
    flex: 1,
    padding: "10px 12px",
    borderRadius: 999,
    border: 0,
    font: "600 14px system-ui, sans-serif",
    color: "#fff",
    background: bg,
    opacity: disabled ? 0.45 : 1,
    cursor: disabled ? "default" : "pointer",
  });
  return (
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
        <span style={{ width: 8, height: 8, borderRadius: 99, background: "#f43f5e" }} />
        <strong>{props.elapsed}</strong>
        <span style={{ opacity: 0.75, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {props.status}
        </span>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {props.manual && (
          <button type="button" onClick={props.onNext} disabled={!props.canNext} style={button("#4c5ce8", !props.canNext)}>
            ▶ Próximo
          </button>
        )}
        <button type="button" onClick={props.onStop} style={button("#e11d48")}>
          ■ Parar
        </button>
      </div>
    </div>
  );
}
