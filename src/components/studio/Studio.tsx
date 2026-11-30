"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DEFAULT_BUBBLE, formatClock } from "@/lib/presentation";
import { isPersistentBackground, type StudioLayout } from "@/lib/studio";
import { WorkerClock } from "@/components/recorder/compositor";
import { buildChain, FX_SAMPLE_RATE } from "./audio-fx";
import { AvatarRenderer } from "./avatar-renderer";
import { canvasImageUrl, composeFrame, frameOf } from "./compose";
import { LayoutControls } from "./controls";
import { Editor } from "./Editor";
import { LayerRecorder, pickLayerType, type Take } from "./layers";
import { OutfitPicker, type OutfitView } from "./OutfitPicker";
import { PassthroughAvatar } from "./passthrough";

/**
 * Estúdio: a pessoa fala com a própria voz e o avatar dela mexe a boca junto
 * (Anam, audio passthrough), por cima da tela compartilhada. Sem roteiro. Cada
 * camada é gravada à parte e vai para a edição (cortes, layout, fundo) antes de
 * virar um vídeo. Tudo fica no navegador.
 */

export interface StudioCreator {
  id: string;
  name: string;
  imageUrl: string;
  /** Tem avatar realista (Anam): sem ele, o avatar entra como foto. */
  realtime: boolean;
  /** Pode criar visuais (dono de um avatar real, com a Anam). */
  canCreateOutfits: boolean;
}

type Phase = "setup" | "connecting" | "ready" | "countdown" | "recording" | "saving" | "editing";

/** A Anam encerra a sessão em 5 min (lib/anam.ts): a gravação para um pouco antes. */
const SESSION_MS = 300_000;
const STOP_MARGIN_MS = 10_000;
/** A prévia desenha a cada quadro, mas o medidor e os relógios da tela mudam no máximo a cada 100 ms. */
const UI_EVERY_MS = 100;
const LAYOUT_KEY = "avatara.estudio.layout";
const VIDEO_ID = "studio-avatar-video";

const DEFAULT_LAYOUT: StudioLayout = { ...DEFAULT_BUBBLE, background: { kind: "original" }, showAvatar: true };

const noopSubscribe = () => () => {};
function browserSupport(): string | null {
  if (typeof window === "undefined") return null;
  if (!navigator.mediaDevices?.getDisplayMedia) return "Este navegador não grava a tela. Use o Chrome ou o Edge no computador.";
  if (typeof MediaRecorder === "undefined" || !pickLayerType("video") || !pickLayerType("audio")) {
    return "Este navegador não grava vídeo. Use o Chrome ou o Edge no computador.";
  }
  if (typeof AudioWorkletNode === "undefined") return "Este navegador não processa áudio. Use o Chrome ou o Edge no computador.";
  return null;
}

function loadLayout(): StudioLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<StudioLayout>) : {};
    // Uma imagem enviada é uma URL local desta aba: não sobrevive a um recarregamento (os fundos prontos, sim).
    const background = saved.background && isPersistentBackground(saved.background) ? saved.background : DEFAULT_LAYOUT.background;
    return { ...DEFAULT_LAYOUT, ...saved, background };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function Studio(props: { creator: StudioCreator; outfits: OutfitView[]; scriptModeHref: string }) {
  const { creator } = props;
  const [phase, setPhase] = useState<Phase>("setup");
  const [outfits, setOutfits] = useState(props.outfits);
  const [outfitId, setOutfitId] = useState<string | null>(null);
  const [layout, setLayout] = useState<StudioLayout>(DEFAULT_LAYOUT);
  const [screenAudio, setScreenAudio] = useState(false);
  const [liveDenoise, setLiveDenoise] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [countdown, setCountdown] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [sessionLeft, setSessionLeft] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [avatarLive, setAvatarLive] = useState(false);
  const [take, setTake] = useState<Take | null>(null);

  const unsupported = useSyncExternalStore(noopSubscribe, browserSupport, () => null);
  const phaseRef = useRef<Phase>("setup");
  const layoutRef = useRef(layout);
  const rendererRef = useRef<AvatarRenderer | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const posterRef = useRef<HTMLImageElement | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  /** A voz já tratada (filtro e redução de ruído): é ela que vai para a Anam e para a gravação. */
  const voiceRef = useRef<MediaStream | null>(null);
  const denoisedRef = useRef(false);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const avatarRef = useRef<PassthroughAvatar | null>(null);
  const avatarVideoRef = useRef<MediaStream | null>(null);
  const avatarAudioRef = useRef<MediaStream | null>(null);
  const screenRef = useRef<MediaStream | null>(null);
  const recRef = useRef<LayerRecorder | null>(null);
  const sessionAtRef = useRef(0);
  const recAtRef = useRef(0);
  const stopRef = useRef<(() => Promise<void>) | null>(null);

  const go = (p: Phase) => {
    phaseRef.current = p;
    setPhase(p);
  };
  const notice = useCallback((text: string) => setNotices((n) => (n.includes(text) ? n : [...n, text])), []);

  // O layout escolhido da última vez (fica só neste navegador).
  const layoutLoadedRef = useRef(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      layoutLoadedRef.current = true;
      setLayout(loadLayout());
    });
    return () => cancelAnimationFrame(id);
  }, []);
  useEffect(() => {
    layoutRef.current = layout;
    // Antes de ler o que estava guardado, não grava o padrão por cima.
    if (!layoutLoadedRef.current) return;
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(layout));
    } catch {
      // Sem armazenamento (aba anônima): segue sem lembrar.
    }
  }, [layout]);

  useEffect(() => {
    const r = new AvatarRenderer();
    r.onFailed = () => notice("A troca de fundo não carregou neste navegador: o avatar sai com o fundo original.");
    rendererRef.current = r;
  }, [notice]);

  const posterUrl = outfits.find((o) => o.id === outfitId)?.imageUrl ?? creator.imageUrl;
  // O retrato entra no vídeo só se o canvas puder lê-lo (CORS); senão o quadro fica cinza.
  useEffect(() => {
    posterRef.current = null;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      posterRef.current = img;
    };
    img.src = canvasImageUrl(posterUrl);
    return () => {
      img.onload = null;
    };
  }, [posterUrl]);

  const avatarSource = useCallback(() => {
    const v = document.getElementById(VIDEO_ID) as HTMLVideoElement | null;
    const live = v && v.videoWidth && avatarVideoRef.current?.getVideoTracks().some((t) => t.readyState === "live");
    return live ? frameOf(v) : frameOf(posterRef.current);
  }, []);

  // Prévia: o avatar com o fundo (e, gravando, a tela por baixo). Para com a aba escondida, e tudo bem:
  // as camadas são gravadas direto das fontes, não deste desenho.
  useEffect(() => {
    let raf = 0;
    let lastUi = 0;
    const meter = new Float32Array(1024);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const canvas = previewRef.current;
      const renderer = rendererRef.current;
      if (!canvas || !renderer) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const p = phaseRef.current;
      const sv = screenVideoRef.current;
      const recording = (p === "recording" || p === "countdown") && sv?.videoWidth;
      const W = recording ? 960 : 360;
      const H = recording ? Math.round((960 * sv!.videoHeight) / sv!.videoWidth) : 640;
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      if (recording) {
        composeFrame(ctx, frameOf(sv!) , avatarSource(), layoutRef.current, renderer);
      } else {
        ctx.fillStyle = "#e7e5e4";
        ctx.fillRect(0, 0, W, H);
        renderer.draw(ctx, avatarSource(), { x: 0, y: 0, w: W, h: H, r: 0 }, layoutRef.current.background);
      }
      // Mudar o estado a cada quadro redesenhava o estúdio inteiro 60 vezes por segundo, e a página
      // gravando ficava sem fôlego para a conexão do avatar (o SDK da Anam a dá por morta em 3 s).
      const now = performance.now();
      if (now - lastUi < UI_EVERY_MS) return;
      lastUi = now;
      const an = analyserRef.current;
      if (an) {
        an.getFloatTimeDomainData(meter);
        let s = 0;
        for (const v of meter) s += v * v;
        setLevel(Math.min(1, Math.sqrt(s / meter.length) * 6));
      }
      if (sessionAtRef.current) {
        const left = SESSION_MS - (performance.now() - sessionAtRef.current);
        setSessionLeft(Math.max(0, Math.floor(left / 1000)));
      }
      if (p === "recording") setElapsed(performance.now() - recAtRef.current);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [avatarSource, notice]);

  const releaseLive = useCallback(async () => {
    sessionAtRef.current = 0;
    setSessionLeft(null);
    setAvatarLive(false);
    setSpeaking(false);
    const a = avatarRef.current;
    avatarRef.current = null;
    avatarVideoRef.current = null;
    avatarAudioRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
    voiceRef.current?.getTracks().forEach((t) => t.stop());
    voiceRef.current = null;
    analyserRef.current = null;
    screenRef.current?.getTracks().forEach((t) => t.stop());
    screenRef.current = null;
    if (screenVideoRef.current) screenVideoRef.current.srcObject = null;
    screenVideoRef.current = null;
    await a?.close();
    const ctx = audioRef.current;
    audioRef.current = null;
    await ctx?.close().catch(() => undefined);
  }, []);

  const stop = useCallback(async () => {
    if (phaseRef.current !== "recording" && phaseRef.current !== "countdown") return;
    const rec = recRef.current;
    recRef.current = null;
    go("saving");
    const sv = screenVideoRef.current;
    const screenSize = { width: sv?.videoWidth || 1280, height: sv?.videoHeight || 720 };
    const result = rec ? await rec.stop(screenSize) : null;
    await releaseLive();
    if (!result?.screen) {
      setError("A gravação saiu vazia. Tente de novo.");
      go("setup");
      return;
    }
    setTake({ ...result, voiceDenoised: denoisedRef.current });
    go("editing");
  }, [releaseLive]);

  /** Liga o microfone e o avatar: a pessoa já vê a boca do avatar seguindo a voz dela. */
  const connect = useCallback(async () => {
    if (phaseRef.current !== "setup") return;
    setError(null);
    setNotices([]);
    go("connecting");
    let mic: MediaStream;
    try {
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
    } catch {
      setError("O microfone não foi liberado. Libere o microfone para este site e tente de novo.");
      go("setup");
      return;
    }
    micRef.current = mic;
    // Criado dentro do clique: o navegador libera o áudio. Em 48 kHz, a taxa da redução de ruído.
    const ctx = new AudioContext({ latencyHint: "interactive", sampleRate: FX_SAMPLE_RATE });
    audioRef.current = ctx;
    const raw = ctx.createMediaStreamSource(mic);
    // Filtro de graves e redução de ruído com IA antes de tudo: o barulho não mexe a boca do avatar.
    const chain = await buildChain(ctx, { denoise: liveDenoise, polish: false });
    raw.connect(chain.input);
    denoisedRef.current = chain.denoised;
    if (liveDenoise && !chain.denoised) notice("A redução de ruído com IA não carregou neste navegador: fica só a do próprio navegador.");
    const source = chain.output;
    const voiceOut = ctx.createMediaStreamDestination();
    source.connect(voiceOut);
    voiceRef.current = voiceOut.stream;
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    analyserRef.current = analyser;

    if (creator.realtime) {
      const avatar = new PassthroughAvatar({
        creatorId: creator.id,
        outfitId,
        videoId: VIDEO_ID,
        onLive: (stream) => {
          avatarVideoRef.current = stream;
          setAvatarLive(true);
        },
        onAudio: (stream) => {
          avatarAudioRef.current = stream;
        },
        onClosed: (reason) => {
          setAvatarLive(false);
          recRef.current?.markAvatarLost();
          notice(`${reason} O resto do vídeo sai com a foto do avatar.`);
        },
      });
      avatar.onSpeaking = setSpeaking;
      avatarRef.current = avatar;
      // O relógio da sessão começa no pedido do token: a Anam pode contar os 5 minutos antes de o vídeo
      // chegar, e a gravação precisa parar antes dela (senão a conexão cai no meio).
      const openedAt = performance.now();
      try {
        await avatar.open();
        await avatar.attachMic(ctx, source);
        sessionAtRef.current = openedAt;
      } catch (err) {
        await avatar.close();
        avatarRef.current = null;
        notice(
          `${err instanceof Error ? err.message : "O avatar ao vivo não abriu."} Dá para gravar assim mesmo: o avatar entra com a foto e a sua voz.`,
        );
      }
    }
    if ((phaseRef.current as Phase) === "connecting") go("ready");
  }, [creator.id, creator.realtime, notice, outfitId, liveDenoise]);

  const record = useCallback(async () => {
    if (phaseRef.current !== "ready") return;
    setError(null);
    let screen: MediaStream;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({
        // Até 1920×1080, o tamanho do vídeo final: a tela inteira de um Retina tem 3× mais pixels, e com
        // a aba escondida o navegador dá menos processador para codificar (a tela saía parada).
        video: { frameRate: { ideal: 30, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
        audio: screenAudio,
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
    screenRef.current = screen;
    const sv = document.createElement("video");
    sv.muted = true;
    sv.playsInline = true;
    sv.srcObject = screen;
    void sv.play().catch(() => undefined);
    screenVideoRef.current = sv;
    screen.getVideoTracks()[0]?.addEventListener("ended", () => void stop());

    go("countdown");
    for (const n of [3, 2, 1]) {
      setCountdown(n);
      await new Promise((r) => setTimeout(r, 1000));
      if ((phaseRef.current as Phase) !== "countdown") return;
    }
    setCountdown(0);

    const rec = new LayerRecorder();
    rec.add("screen", screen.getVideoTracks(), "video");
    if (screen.getAudioTracks().length) rec.add("screenAudio", screen.getAudioTracks(), "audio");
    const voice = voiceRef.current ?? micRef.current;
    if (voice) rec.add("voice", voice.getAudioTracks(), "audio");
    // Só com o avatar ainda ao vivo: se a conexão caiu antes de gravar, ele entra como foto.
    const avatarTracks = avatarVideoRef.current?.getVideoTracks().filter((t) => t.readyState === "live") ?? [];
    if (avatarTracks.length && avatarRef.current?.live) {
      // Vídeo e áudio do avatar no mesmo arquivo: a boca e a voz que voltam da Anam ficam juntas.
      const tracks = [...avatarTracks];
      const audio = avatarAudioRef.current?.getAudioTracks() ?? avatarVideoRef.current!.getAudioTracks();
      for (const t of audio) if (t.readyState === "live" && !tracks.some((x) => x.id === t.id)) tracks.push(t);
      rec.add("avatar", tracks, "av");
    }
    recRef.current = rec;
    recAtRef.current = performance.now();
    setElapsed(0);
    go("recording");
  }, [screenAudio, stop]);

  useEffect(() => {
    stopRef.current = stop;
  }, [stop]);

  // Fim da sessão do avatar: fecha a gravação antes da Anam cortar. Pelo relógio de um Worker,
  // porque o laço da prévia (requestAnimationFrame) para quando a pessoa vai para outra aba.
  useEffect(() => {
    if (phase !== "recording") return;
    const clock = new WorkerClock(500);
    const off = clock.onTick(() => {
      if (!sessionAtRef.current || !avatarRef.current?.live) return;
      if (SESSION_MS - (performance.now() - sessionAtRef.current) > STOP_MARGIN_MS) return;
      off();
      notice("A gravação parou perto de 5 minutos, o tempo máximo de uma sessão do avatar ao vivo.");
      void stopRef.current?.();
    });
    return () => {
      off();
      clock.dispose();
    };
  }, [phase, notice]);

  // Gravando, a pessoa quer mostrar o próprio site: um link na mesma aba fecharia o estúdio (e a
  // gravação, o microfone e o avatar). Os links abrem numa aba nova e o estúdio segue gravando por
  // trás; a tela inteira mostra o que ela clica. Sair da página de outro jeito pede confirmação.
  useEffect(() => {
    if (phase !== "countdown" && phase !== "recording" && phase !== "saving") return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return;
      if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
      e.preventDefault();
      e.stopPropagation();
      window.open(url.href, "_blank");
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [phase]);

  const cancelLive = useCallback(async () => {
    await releaseLive();
    go("setup");
  }, [releaseLive]);

  // Saiu da página: solta microfone, tela e a sessão paga.
  useEffect(
    () => () => {
      recRef.current?.cancel();
      void releaseLive();
    },
    [releaseLive],
  );

  if (phase === "editing" && take) {
    return (
      <Editor
        take={take}
        creatorId={creator.id}
        defaultTitle={`Estúdio · ${creator.name} · ${new Date().toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`}
        posterUrl={posterUrl}
        initialLayout={layout}
        onLayout={setLayout}
        onDiscard={() => {
          setTake(null);
          go("setup");
        }}
      />
    );
  }

  const live = phase === "ready" || phase === "countdown" || phase === "recording";
  const busy = phase !== "setup";
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-3xl bg-ink ring-1 ring-black/10">
          <div className={`relative grid place-items-center ${phase === "recording" || phase === "countdown" ? "" : "aspect-video"}`}>
            <canvas
              ref={previewRef}
              className={phase === "recording" || phase === "countdown" ? "block h-auto w-full" : "h-full max-h-full w-auto rounded-2xl"}
            />
            {phase === "countdown" && (
              <div className="absolute inset-0 grid place-items-center bg-black/40 text-8xl font-extrabold text-white">{countdown}</div>
            )}
          </div>
          {/* O vídeo da Anam: escondido, a prévia desenha a partir dele. */}
          <video id={VIDEO_ID} autoPlay playsInline muted className="pointer-events-none absolute left-0 top-0 size-px opacity-0" />
          {live && (
            <div className="absolute left-3 top-3 flex flex-wrap gap-2 text-xs font-semibold">
              {phase === "recording" && (
                <span className="flex items-center gap-1.5 rounded-full bg-rose-600 px-2.5 py-1 text-white">
                  <span className="size-2 animate-pulse rounded-full bg-white" />
                  {formatClock(elapsed)}
                </span>
              )}
              <span className="rounded-full bg-black/60 px-2.5 py-1 text-white">
                {avatarLive ? (speaking ? "🗣 Avatar falando" : "Avatar ao vivo") : "Avatar em foto"}
              </span>
              {sessionLeft !== null && avatarLive && (
                <span className="rounded-full bg-black/60 px-2.5 py-1 text-white">Sessão: {formatClock(sessionLeft * 1000)}</span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {phase === "setup" && (
            <button
              type="button"
              onClick={() => void connect()}
              disabled={Boolean(unsupported)}
              className="bg-brand rounded-full px-6 py-3 font-semibold text-white shadow-lg disabled:opacity-50"
            >
              🎙 Ligar o avatar e o microfone
            </button>
          )}
          {phase === "connecting" && <span className="text-sm text-muted">Ligando o avatar ao vivo…</span>}
          {phase === "ready" && (
            <>
              <button type="button" onClick={() => void record()} className="bg-brand rounded-full px-6 py-3 font-semibold text-white shadow-lg">
                ● Gravar a tela
              </button>
              <button type="button" onClick={() => void cancelLive()} className="rounded-full bg-white px-5 py-2.5 text-sm ring-1 ring-black/10">
                Desligar
              </button>
            </>
          )}
          {(phase === "recording" || phase === "countdown") && (
            <>
              <button type="button" onClick={() => void stop()} className="rounded-full bg-ink px-6 py-3 font-semibold text-white">
                ■ Parar e editar
              </button>
              <a href="/" target="_blank" rel="noopener" className="rounded-full bg-white px-5 py-2.5 text-sm font-medium ring-1 ring-black/10 hover:bg-stone-50">
                ↗ Mostrar o site numa aba nova
              </a>
            </>
          )}
          {phase === "saving" && <span className="text-sm text-muted">Juntando as camadas…</span>}
          {live && (
            <span className="flex items-center gap-2 text-xs text-muted" aria-label="Volume do microfone">
              🎙
              <span className="h-1.5 w-24 overflow-hidden rounded-full bg-stone-200">
                <span className="block h-full rounded-full bg-emerald-500 transition-[width]" style={{ width: `${Math.round(level * 100)}%` }} />
              </span>
            </span>
          )}
        </div>

        {phase === "ready" && (
          <p className="text-sm text-stone-600">
            Fale um pouco: o avatar mexe a boca com a sua voz, meio segundo depois (no vídeo final fica sincronizado). Quando
            estiver pronto, grave a tela. Para mostrar outras janelas ou este site, escolha <strong>Tela inteira</strong>.
          </p>
        )}
        {phase === "recording" && (
          <p className="text-sm text-stone-600">
            Gravando. Pode ir para outras abas e programas: o estúdio continua gravando nesta aba. Os links do site abrem numa aba
            nova; volte aqui para parar.
          </p>
        )}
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
      </div>

      <div className="space-y-4">
        <div className="space-y-4 rounded-3xl bg-white p-4 ring-1 ring-black/5">
          <OutfitPicker
            creatorId={creator.id}
            mainImageUrl={creator.imageUrl}
            outfits={outfits}
            selected={outfitId}
            onSelect={setOutfitId}
            onChange={setOutfits}
            canCreate={creator.canCreateOutfits}
            disabled={busy}
          />
          {busy && phase !== "editing" && <p className="text-xs text-muted">Para trocar de visual, desligue o avatar.</p>}
          <LayoutControls layout={layout} onChange={setLayout} />
          <div className="grid gap-1.5 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={liveDenoise} disabled={phase !== "setup"} onChange={(e) => setLiveDenoise(e.target.checked)} className="mt-1" />
              <span>
                Redução de ruído com IA no microfone
                <span className="block text-xs text-muted">Tira ventilador, teclado e barulho de rua antes de a voz ir para o avatar.</span>
              </span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={screenAudio} disabled={phase === "recording"} onChange={(e) => setScreenAudio(e.target.checked)} />
              Gravar também o som da tela
            </label>
          </div>
        </div>

        <div className="space-y-1.5 rounded-3xl bg-stone-50 p-4 text-xs text-stone-600">
          <p className="font-semibold text-stone-700">Como funciona</p>
          <p>
            1. Ligue o avatar e o microfone. 2. Grave a tela e fale normalmente: o avatar fala junto com a sua voz. 3. Pare e
            edite: corte trechos, mude o lugar e o fundo do avatar e baixe o vídeo.
          </p>
          <p>Use fone de ouvido e um lugar silencioso. Uma sessão do avatar vai até 5 minutos (ou 3, no plano gratuito da Anam).</p>
          <p>
            No Mac, na primeira vez, libere o navegador em Ajustes do Sistema → Privacidade e Segurança → Gravação de Tela e
            Áudio do Sistema.
          </p>
          <p>
            Prefere que o avatar leia um texto com a voz padrão?{" "}
            <Link href={props.scriptModeHref} className="text-brand-2 underline">
              Gravar com roteiro
            </Link>
            .
          </p>
        </div>
      </div>
    </div>
  );
}
