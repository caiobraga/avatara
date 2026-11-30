"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatClock, outputSize, pickFormat, recordingFileName } from "@/lib/presentation";
import {
  alignEnvelopes,
  avatarVoiceCut,
  longSilences,
  stitchVoice,
  removeRanges,
  type AudioEnhance,
  editedDuration,
  editedToSource,
  envelope,
  initialSegments,
  keptSegments,
  sourceToEdited,
  splitAt,
  toggleRemoved,
  type Segment,
  type StudioLayout,
} from "@/lib/studio";
import { enhanceBuffer } from "./audio-fx";
import { jawTrack, lipOffset, voiceTrack } from "./lipsync";
import { AvatarRenderer, type AvatarSource } from "./avatar-renderer";
import { canvasImageUrl, composeFrame, frameOf } from "./compose";
import { WorkerClock } from "@/components/recorder/compositor";
import { LayoutControls } from "./controls";
import { useDialog } from "@/components/dialog";
import { decodeLayer, prepareVideo, seekTo, type Take } from "./layers";
import { saveVideo, thumbFrom } from "./save-video";

/**
 * Edição da gravação: corta trechos, muda o lugar, o tamanho e o fundo do avatar,
 * acerta a sincronia da voz com a boca e exporta um vídeo só. As camadas (tela,
 * avatar, voz, som da tela) continuam separadas até a exportação.
 *
 * Tempos: "fonte" é o relógio da gravação (0 = começo da tela); "editado" é a
 * posição no vídeo depois dos cortes (lib/studio.ts converte um no outro).
 */

/** Atraso padrão da boca do avatar em relação à voz, quando não dá para medir. */
const DEFAULT_LAG = 0.5;
/** Abaixo disso a correlação não prova nada (voz baixa, pouca fala): fica o atraso padrão. */
const MIN_ALIGN_SCORE = 0.3;
const PREVIEW_WIDTH = 960;

interface Media {
  screen: HTMLVideoElement;
  avatar: HTMLVideoElement | null;
  voice: AudioBuffer | null;
  /**
   * A voz que voltou da Anam, no mesmo arquivo do vídeo do avatar: sempre junto da boca.
   * Se a conexão caiu, dali em diante é a voz do microfone, no mesmo relógio (stitchVoice).
   */
  avatarVoice: AudioBuffer | null;
  screenAudio: AudioBuffer | null;
  /** Segundos no arquivo do avatar em que a conexão caiu (dali em diante, a foto); null: não caiu. */
  avatarEnd: number | null;
}

/**
 * Se a conexão do avatar caiu durante a gravação, a voz dele para ali, mas o
 * microfone gravou até o fim: junta as duas num só áudio, no relógio do arquivo
 * do avatar. `base`: onde um som do microfone aparece no arquivo do avatar.
 */
function stitchAvatarVoice(back: AudioBuffer, voice: AudioBuffer, base: number, lost: number): { buffer: AudioBuffer; cut: number } | null {
  if (back.sampleRate !== voice.sampleRate) return null;
  const rate = back.sampleRate;
  const cut = avatarVoiceCut(envelope(back.getChannelData(0), rate, 10), 10, lost);
  const channels = Array.from({ length: back.numberOfChannels }, (_, c) =>
    stitchVoice(back.getChannelData(c), voice.getChannelData(Math.min(c, voice.numberOfChannels - 1)), rate, base, cut),
  );
  const buffer = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate: rate });
  channels.forEach((d, c) => buffer.copyToChannel(d, c));
  return { buffer, cut };
}

type VoiceSource = "avatar" | "mic";

/** Medidas pela boca (lipsync.ts): segundos entre um som na voz e a boca no vídeo do avatar. */
interface LipSync {
  mic: number | null;
  avatar: number | null;
}

/** O que decide onde a boca e a voz ficam no tempo. */
interface SyncState {
  align: number | null;
  lag: number;
  voiceSource: VoiceSource;
  lip: LipSync;
}

/** Quanto do começo do vídeo do avatar a medida pela boca lê (o atraso é o mesmo no resto). */
const LIP_SECONDS = 60;

interface Result {
  url: string;
  name: string;
  size: number;
  blob: Blob;
  thumb: Blob | null;
  durationMs: number;
}

type SaveState = { kind: "idle" } | { kind: "saving"; progress: number } | { kind: "saved"; id: string } | { kind: "error"; message: string };

/** Volume médio de um áudio (para saber se a voz que voltou da Anam veio de verdade). */
function loudness(buf: AudioBuffer): number {
  const d = buf.getChannelData(0);
  let sum = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 16) {
    sum += d[i] * d[i];
    n++;
  }
  return Math.sqrt(sum / Math.max(1, n));
}

/**
 * Onde a voz do microfone aparece no arquivo do avatar: segundos entre um som no
 * microfone e o mesmo som no arquivo do avatar. Compara os dois arquivos direto,
 * sem depender de quando cada gravação começou. null se não der para medir.
 */
function measureAlign(voice: AudioBuffer, avatarVoice: AudioBuffer): number | null {
  const frameMs = 10;
  const a = envelope(voice.getChannelData(0), voice.sampleRate, frameMs);
  const b = envelope(avatarVoice.getChannelData(0), avatarVoice.sampleRate, frameMs);
  const limit = 30_000; // até 5 minutos
  const r = alignEnvelopes(a.subarray(0, limit), b.subarray(0, limit), -100, 300);
  return r.score >= MIN_ALIGN_SCORE ? (r.lag * frameMs) / 1000 : null;
}

export function Editor(props: {
  take: Take;
  creatorId: string;
  /** Nome sugerido para o vídeo guardado. */
  defaultTitle: string;
  posterUrl: string;
  initialLayout: StudioLayout;
  onLayout: (l: StudioLayout) => void;
  onDiscard: () => void;
}) {
  const { take } = props;
  const [media, setMedia] = useState<Media | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [duration, setDuration] = useState(take.duration);
  const [segments, setSegments] = useState<Segment[]>(() => initialSegments(take.duration));
  const [layout, setLayoutState] = useState(props.initialLayout);
  /** Ajuste fino da boca em relação ao microfone (só com a voz do microfone). */
  const [lag, setLag] = useState(0);
  /** Segundos entre um som no microfone e o mesmo som no arquivo do avatar (null: não medido). */
  const [align, setAlign] = useState<number | null>(null);
  const [voiceSource, setVoiceSource] = useState<VoiceSource>("mic");
  const [lip, setLip] = useState<LipSync>({ mic: null, avatar: null });
  const [lipStatus, setLipStatus] = useState<{ kind: "idle" | "measuring" | "done" | "failed"; progress: number }>({ kind: "idle", progress: 0 });
  // A voz que já passou pela IA ao vivo não precisa de outra passada (ela só tiraria um pouco de brilho).
  const [enhance, setEnhance] = useState<AudioEnhance>({ denoise: !take.voiceDenoised, polish: true });
  /** A voz ativa já tratada (key diz para qual fonte e opções). */
  const [processed, setProcessed] = useState<{ key: string; buffer: AudioBuffer } | null>(null);
  const [processing, setProcessing] = useState(false);
  const [fxNote, setFxNote] = useState<string | null>(null);
  const [silenceNote, setSilenceNote] = useState<string | null>(null);
  const [dropNote, setDropNote] = useState<string | null>(null);
  const [voiceVol, setVoiceVol] = useState(1);
  const [screenVol, setScreenVol] = useState(0.7);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState<number | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [title, setTitle] = useState(props.defaultTitle);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const rendererRef = useRef<AvatarRenderer | null>(null);
  const posterRef = useRef<HTMLImageElement | null>(null);
  const stateRef = useRef({ segments, layout, lag, voiceVol, screenVol, t, voiceSource, align, lip: { mic: null, avatar: null } as LipSync, processed: null as { key: string; buffer: AudioBuffer } | null, fxKey: "" });
  const playRef = useRef<{ ctxStart: number; editedStart: number; sources: AudioBufferSourceNode[]; raf: number } | null>(null);
  const cancelExportRef = useRef(false);
  const titleRef = useRef(props.defaultTitle);
  const dialog = useDialog();

  const fxKey = `${voiceSource}:${enhance.denoise ? 1 : 0}${enhance.polish ? 1 : 0}`;
  // Os laços de desenho (requestAnimationFrame, relógio do Worker) leem o estado mais recente daqui.
  useLayoutEffect(() => {
    stateRef.current = { segments, layout, lag, voiceVol, screenVol, t, voiceSource, align, lip, processed, fxKey };
    titleRef.current = title;
  });
  const total = editedDuration(segments);
  const setLayout = (l: StudioLayout) => {
    setLayoutState(l);
    props.onLayout(l);
  };

  // Carrega as camadas: vídeos prontos para pular de ponto a ponto, áudios como AudioBuffer.
  useEffect(() => {
    let cancelled = false;
    const ctx = new AudioContext();
    audioRef.current = ctx;
    rendererRef.current = new AvatarRenderer();
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      posterRef.current = img;
    };
    img.src = canvasImageUrl(props.posterUrl);
    (async () => {
      try {
        const [screen, avatar, voice, screenAudio, back] = await Promise.all([
          prepareVideo(take.screen!.blob),
          take.avatar ? prepareVideo(take.avatar.blob).catch(() => null) : null,
          take.voice ? decodeLayer(ctx, take.voice.blob) : null,
          take.screenAudio ? decodeLayer(ctx, take.screenAudio.blob) : null,
          // O áudio do próprio arquivo do avatar (a voz que voltou da Anam).
          take.avatar ? decodeLayer(ctx, take.avatar.blob) : null,
        ]);
        if (cancelled) return;
        let avatarVoice = back && loudness(back) > 0.003 ? back : null;
        const measured = voice && avatarVoice ? measureAlign(voice, avatarVoice) : null;
        if (voice && avatarVoice) setAlign(measured);
        // A conexão do avatar caiu (marcada ao gravar, ou o arquivo dele acaba bem antes da tela):
        // dali em diante, a foto e a voz do microfone. Sem isso, o vídeo ficava mudo até o fim.
        const avo = take.avatar?.offset ?? 0;
        const avatarLen = Math.max(back?.duration ?? 0, avatar && Number.isFinite(avatar.duration) ? avatar.duration : 0);
        const lost =
          take.avatarLostAt !== undefined
            ? Math.max(0, take.avatarLostAt - avo)
            : take.avatar && avatarLen > 0 && avo + avatarLen < take.duration - 1
              ? avatarLen
              : null;
        let avatarEnd = lost;
        if (lost !== null && avatarVoice && voice) {
          const base = measured ?? (take.voice?.offset ?? 0) - avo + DEFAULT_LAG;
          const stitched = stitchAvatarVoice(avatarVoice, voice, base, lost);
          if (stitched) {
            avatarVoice = stitched.buffer;
            avatarEnd = stitched.cut;
          }
        }
        if (lost !== null) {
          setDropNote(
            `A conexão do avatar caiu aos ${formatClock((avo + (avatarEnd ?? lost)) * 1000)} da gravação: daí em diante o vídeo usa a foto do avatar e a voz do microfone.`,
          );
        }
        // Com a voz da Anam no arquivo do avatar, ela é a padrão: a boca e a voz saem juntas.
        setVoiceSource(avatarVoice ? "avatar" : "mic");
        // O relógio da página conta um pouco a mais que o vídeo da tela (o gravador demora a soltar o 1º quadro).
        const real = Number.isFinite(screen.duration) && screen.duration > 0 ? Math.min(take.duration, screen.duration) : take.duration;
        setDuration(real);
        setSegments(initialSegments(real));
        setMedia({ screen, avatar, voice, avatarVoice, screenAudio, avatarEnd });
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Não deu para abrir a gravação.");
      }
    })();
    return () => {
      cancelled = true;
      void ctx.close().catch(() => undefined);
    };
  }, [take, props.posterUrl]);

  /** Mede a sincronia pela boca do avatar (abertura da mandíbula × volume da voz). */
  const measureLip = useCallback(async () => {
    if (!media?.avatar || !take.avatar) return;
    setLipStatus({ kind: "measuring", progress: 0 });
    try {
      const jaw = await jawTrack(take.avatar.blob, LIP_SECONDS, (progress) => setLipStatus({ kind: "measuring", progress }));
      if (!jaw) throw new Error("rosto não lido");
      const next: LipSync = {
        mic: media.voice ? lipOffset(voiceTrack(media.voice), jaw) : null,
        avatar: media.avatarVoice ? lipOffset(voiceTrack(media.avatarVoice), jaw) : null,
      };
      setLip(next);
      setLipStatus({ kind: next.mic !== null || next.avatar !== null ? "done" : "failed", progress: 1 });
    } catch (err) {
      console.warn("medida pela boca falhou:", err);
      setLipStatus({ kind: "failed", progress: 1 });
    }
  }, [media, take.avatar]);

  useEffect(() => {
    if (!media?.avatar) return;
    // setTimeout, não requestAnimationFrame: este para com a aba escondida.
    const id = setTimeout(() => void measureLip(), 0);
    return () => clearTimeout(id);
  }, [media, measureLip]);

  // Trata a voz ativa (IA de ruído, compressor, volume) uma vez, fora do tempo real, a cada mudança das opções.
  useEffect(() => {
    if (!media) return;
    const raw = voiceSource === "avatar" && media.avatarVoice ? media.avatarVoice : media.voice;
    if (!raw || (!enhance.denoise && !enhance.polish)) return;
    let cancelled = false;
    const key = fxKey;
    const id = setTimeout(() => {
      setProcessing(true);
      enhanceBuffer(raw, enhance)
        .then(({ buffer, denoised }) => {
          if (cancelled) return;
          setProcessed({ key, buffer });
          setFxNote(enhance.denoise && !denoised ? "A redução de ruído com IA não carregou neste navegador: ficou só o tratamento da voz." : null);
        })
        .catch((err) => {
          console.warn("tratamento do áudio falhou:", err);
          if (!cancelled) setFxNote("Não deu para tratar o áudio neste navegador: o vídeo sai com a voz como foi gravada.");
        })
        .finally(() => {
          if (!cancelled) setProcessing(false);
        });
    });
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [media, voiceSource, enhance, fxKey]);

  useEffect(
    () => () => {
      if (result) URL.revokeObjectURL(result.url);
    },
    [result],
  );

  /**
   * Onde o arquivo do avatar está no tempo de fonte s. A voz do microfone manda
   * (fica junto da tela); o avatar é adiantado pelo atraso medido. Sem medida, usa
   * o começo do arquivo do avatar mais o atraso padrão.
   */
  const avatarTime = useCallback(
    (s: number, st: SyncState) => {
      const vo = take.voice?.offset ?? 0;
      // Voz do microfone → tempo do arquivo do avatar, pela medida do áudio (ou o atraso padrão).
      const base = st.align ?? vo - (take.avatar?.offset ?? 0) + DEFAULT_LAG;
      // Com o microfone, a boca vai para onde a medida pela boca mandar; o ajuste fino mexe nela.
      if (st.voiceSource === "mic") return s - vo + (st.lip.mic ?? base) + st.lag;
      return s - vo + base;
    },
    [take.voice?.offset, take.avatar?.offset],
  );

  /** Com a voz do avatar: onde, no arquivo dele, está o som que casa com a boca mostrada no tempo s. */
  const avatarVoiceTime = useCallback((s: number, st: SyncState) => avatarTime(s, st) - (st.lip.avatar ?? 0) - st.lag, [avatarTime]);

  /** Onde cada vídeo deve estar no tempo de fonte s. */
  const positions = useCallback(
    (s: number, st: SyncState) => ({ screen: s, avatar: avatarTime(s, st) }),
    [avatarTime],
  );

  const avatarFrame = useCallback(
    (m: Media, s: number, st: SyncState): AvatarSource => {
      const a = m.avatar;
      const at = positions(s, st).avatar;
      const end = Math.min(Number.isFinite(a?.duration) ? a!.duration : Infinity, m.avatarEnd ?? Infinity);
      if (a && a.videoWidth && at >= 0 && at <= end) return frameOf(a);
      return frameOf(posterRef.current);
    },
    [positions],
  );

  const draw = useCallback(
    (ctx: CanvasRenderingContext2D, m: Media, s: number) => {
      const st = stateRef.current;
      composeFrame(ctx, frameOf(m.screen), avatarFrame(m, s, st), st.layout, rendererRef.current!);
    },
    [avatarFrame],
  );

  const previewCtx = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return null;
    const size = outputSize(take.screenSize.width, take.screenSize.height, PREVIEW_WIDTH);
    if (c.width !== size.width || c.height !== size.height) {
      c.width = size.width;
      c.height = size.height;
    }
    return c.getContext("2d");
  }, [take.screenSize]);

  /** Mostra o quadro do tempo editado e (parado) espera os vídeos pularem até lá. */
  const showAt = useCallback(
    async (edited: number) => {
      if (!media) return;
      const st = stateRef.current;
      const s = editedToSource(st.segments, edited);
      const pos = positions(s, st);
      await Promise.all([seekTo(media.screen, pos.screen), media.avatar ? seekTo(media.avatar, Math.max(0, pos.avatar)) : null]);
      const ctx = previewCtx();
      if (ctx) draw(ctx, media, s);
    },
    [media, positions, previewCtx, draw],
  );

  // Redesenha o quadro parado quando o layout muda (o recorte do fundo carrega aos poucos: tenta de novo).
  useEffect(() => {
    if (!media || playing) return;
    void showAt(stateRef.current.t);
    const again = setTimeout(() => void showAt(stateRef.current.t), 1200);
    return () => clearTimeout(again);
  }, [media, layout, lag, align, lip, voiceSource, playing, showAt]);

  /** Agenda os áudios de cada trecho mantido, a partir do tempo editado `from`, em `when` (relógio do AudioContext). */
  const scheduleAudio = useCallback(
    (
      ctx: BaseAudioContext,
      out: AudioNode,
      m: Media,
      from: number,
      when: number,
      segs: Segment[],
      vols: { voice: number; screen: number },
      st: SyncState,
    ) => {
      // A voz da Anam sai do arquivo do avatar no mesmo ponto do vídeo dele: pos = avatarTime(s).
      const useAvatarVoice = st.voiceSource === "avatar" && m.avatarVoice;
      const fx = stateRef.current.processed;
      const voiceBuf = fx && fx.key === stateRef.current.fxKey ? fx.buffer : useAvatarVoice ? m.avatarVoice : m.voice;
      const voiceOffset = useAvatarVoice ? -avatarVoiceTime(0, st) : (take.voice?.offset ?? 0);
      const sources: AudioBufferSourceNode[] = [];
      let edited = 0;
      for (const k of keptSegments(segs)) {
        const len = k.end - k.start;
        const segFrom = Math.max(0, from - edited);
        if (segFrom < len) {
          const srcStart = k.start + segFrom;
          const at = when + (edited + segFrom - from);
          const dur = len - segFrom;
          const layers: [AudioBuffer | null, number, number][] = [
            [voiceBuf, voiceOffset, vols.voice],
            [m.screenAudio, take.screenAudio?.offset ?? 0, vols.screen],
          ];
          for (const [buf, offset, vol] of layers) {
            if (!buf || vol <= 0) continue;
            let pos = srcStart - offset;
            let start = at;
            let d = dur;
            if (pos < 0) {
              start -= pos;
              d += pos;
              pos = 0;
            }
            if (d <= 0 || pos >= buf.duration) continue;
            const src = ctx.createBufferSource();
            src.buffer = buf;
            const g = ctx.createGain();
            g.gain.value = vol;
            src.connect(g).connect(out);
            src.start(Math.max(ctx.currentTime, start), pos, Math.min(d, buf.duration - pos));
            sources.push(src);
          }
        }
        edited += len;
      }
      return sources;
    },
    [take.voice?.offset, take.screenAudio?.offset, avatarVoiceTime],
  );

  const pause = useCallback(() => {
    const p = playRef.current;
    if (!p) return;
    cancelAnimationFrame(p.raf);
    p.sources.forEach((s) => {
      try {
        s.stop();
      } catch {
        // já parou
      }
    });
    playRef.current = null;
    media?.screen.pause();
    media?.avatar?.pause();
    setPlaying(false);
  }, [media]);

  const play = useCallback(async () => {
    const ctx = audioRef.current;
    if (!media || !ctx || playRef.current) return;
    await ctx.resume();
    const st = stateRef.current;
    const from = st.t >= total - 0.05 ? 0 : st.t;
    await showAt(from);
    const ctxStart = ctx.currentTime + 0.08;
    const sources = scheduleAudio(ctx, ctx.destination, media, from, ctxStart, st.segments, { voice: st.voiceVol, screen: st.screenVol }, st);
    void media.screen.play().catch(() => undefined);
    void media.avatar?.play().catch(() => undefined);
    const p = { ctxStart, editedStart: from, sources, raf: 0 };
    playRef.current = p;
    setPlaying(true);
    let lastUi = 0;
    const loop = () => {
      if (playRef.current !== p) return;
      p.raf = requestAnimationFrame(loop);
      const cur = stateRef.current;
      const edited = p.editedStart + Math.max(0, ctx.currentTime - p.ctxStart);
      if (edited >= editedDuration(cur.segments)) {
        setT(editedDuration(cur.segments));
        pause();
        return;
      }
      const s = editedToSource(cur.segments, edited);
      const pos = positions(s, cur);
      // Corrige o vídeo que escorregou (ou que precisa pular um corte). Nunca no meio de um pulo:
      // pular de novo antes do anterior terminar deixava a imagem parada.
      if (!media.screen.seeking && Math.abs(media.screen.currentTime - pos.screen) > 0.25) media.screen.currentTime = pos.screen;
      if (media.avatar && !media.avatar.seeking && pos.avatar >= 0 && Math.abs(media.avatar.currentTime - pos.avatar) > 0.25) {
        media.avatar.currentTime = pos.avatar;
      }
      const c = previewCtx();
      if (c) draw(c, media, s);
      if (performance.now() - lastUi > 120) {
        lastUi = performance.now();
        setT(edited);
      }
    };
    p.raf = requestAnimationFrame(loop);
  }, [media, total, showAt, scheduleAudio, positions, previewCtx, draw, pause]);

  // Mudou corte, volume ou sincronia tocando: recomeça do ponto atual com o que mudou.
  useEffect(() => {
    if (!playRef.current) return;
    pause();
    void play();
    // Só quando estes mudam; play/pause mudam junto com media.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segments, voiceVol, screenVol, lag, voiceSource, processed, lip]);

  const seekEdited = (edited: number) => {
    const wasPlaying = Boolean(playRef.current);
    pause();
    const v = Math.max(0, Math.min(edited, total));
    stateRef.current.t = v;
    setT(v);
    if (wasPlaying) void play();
    else void showAt(v);
  };

  // Linha do tempo: em tempo de fonte (os trechos cortados aparecem riscados).
  const sourceNow = editedToSource(segments, t);
  const currentIndex = segments.findIndex((s) => sourceNow >= s.start && sourceNow < s.end);
  const onTimelineClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const s = ((e.clientX - rect.left) / rect.width) * duration;
    seekEdited(sourceToEdited(segments, s));
  };
  const split = () => setSegments((segs) => splitAt(segs, sourceNow));
  const toggleCurrent = () => currentIndex >= 0 && setSegments((segs) => toggleRemoved(segs, currentIndex));
  const cutBefore = () => {
    let segs = splitAt(segments, sourceNow);
    segs = segs.map((s) => (s.end <= sourceNow + 1e-6 ? { ...s, removed: true } : s));
    setSegments(segs);
    seekEdited(0);
  };
  const cutAfter = () => {
    let segs = splitAt(segments, sourceNow);
    segs = segs.map((s) => (s.start >= sourceNow - 1e-6 ? { ...s, removed: true } : s));
    setSegments(segs);
  };

  /** Corta as pausas longas da fala (mais de 1,2 s), deixando um respiro nas pontas. */
  const cutSilences = () => {
    if (!media) return;
    const st = stateRef.current;
    const useAvatar = st.voiceSource === "avatar" && media.avatarVoice;
    // A voz já limpa pela IA, quando houver: nela as pausas ficam em silêncio de verdade.
    const fx = st.processed && st.processed.key === st.fxKey ? st.processed.buffer : null;
    const buf = fx ?? (useAvatar ? media.avatarVoice : media.voice);
    if (!buf) {
      setSilenceNote("Esta gravação não tem a voz para achar as pausas.");
      return;
    }
    const env = envelope(buf.getChannelData(0), buf.sampleRate, 10);
    // Tempo no áudio → tempo de fonte (o mesmo mapa usado para tocar).
    const shift = useAvatar ? -avatarVoiceTime(0, st) : (take.voice?.offset ?? 0);
    const ranges = longSilences(env, 10)
      .map((r) => ({ start: Math.max(0, r.start + shift), end: Math.min(duration, r.end + shift) }))
      .filter((r) => r.end - r.start > 0.2);
    if (!ranges.length) {
      setSilenceNote("Não achamos pausas longas para cortar.");
      return;
    }
    const before = editedDuration(st.segments);
    const next = removeRanges(st.segments, ranges);
    setSegments(next);
    const saved = before - editedDuration(next);
    setSilenceNote(`${ranges.length} ${ranges.length === 1 ? "pausa cortada" : "pausas cortadas"} (${saved.toFixed(1).replace(".", ",")} s a menos). Dá para desfazer.`);
  };

  /** Guarda o vídeo exportado em "Meus vídeos" (Minha área). */
  const store = useCallback(async (r: Result) => {
    setSave({ kind: "saving", progress: 0 });
    try {
      const id = await saveVideo(r.blob, r.thumb, { creatorId: props.creatorId, title: titleRef.current, durationMs: r.durationMs }, (progress) =>
        setSave({ kind: "saving", progress }),
      );
      setSave({ kind: "saved", id });
    } catch (err) {
      setSave({ kind: "error", message: err instanceof Error ? err.message : "Não deu para guardar o vídeo." });
    }
  }, [props.creatorId]);

  const exportVideo = useCallback(async () => {
    const ctx = audioRef.current;
    if (!media || !ctx) return;
    pause();
    const format = pickFormat((m) => MediaRecorder.isTypeSupported(m));
    if (!format) {
      setExportError("Este navegador não grava em MP4 nem em WebM.");
      return;
    }
    setExportError(null);
    setResult((r) => {
      if (r) URL.revokeObjectURL(r.url);
      return null;
    });
    cancelExportRef.current = false;
    setExporting(0);
    await ctx.resume();

    const st = { ...stateRef.current };
    const size = outputSize(take.screenSize.width, take.screenSize.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const c2d = canvas.getContext("2d", { alpha: false })!;
    const track = canvas.captureStream(0).getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    const dest = ctx.createMediaStreamDestination();
    // Silêncio contínuo: sem ele, o MP4 do Chrome espera o primeiro som para começar.
    const silence = ctx.createConstantSource();
    silence.offset.value = 0;
    silence.connect(dest);
    silence.start();
    const recorder = new MediaRecorder(new MediaStream([track, ...dest.stream.getAudioTracks()]), {
      mimeType: format.mimeType,
      videoBitsPerSecond: 6_000_000,
      audioBitsPerSecond: 160_000,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    let recorderError: string | null = null;
    recorder.onerror = (e) => {
      const err = (e as Event & { error?: DOMException }).error;
      recorderError = err?.name ?? "erro";
    };
    /** Segundos de fato gravados (pelo relógio do áudio): o arquivo só vai para "Meus vídeos" se bater com o total. */
    let recorded = 0;
    /** Segundos que cada trecho devia gravar (o começo de um trecho pode andar uns décimos antes de gravar). */
    let planned = 0;
    const clock = new WorkerClock(33);
    const kept = keptSegments(st.segments);
    const totalLen = editedDuration(st.segments);
    let done = 0;
    let sources: AudioBufferSourceNode[] = [];

    let thumb: Promise<Blob | null> | null = null;
    const frame = (s: number) => {
      composeFrame(c2d, frameOf(media.screen), avatarFrame(media, s, st), st.layout, rendererRef.current!);
      track.requestFrame();
      // A capa: um quadro de pouco depois do começo (o primeiro pode sair antes do vídeo andar).
      if (!thumb && done + (s - (kept[0]?.start ?? 0)) > 0.5) thumb = thumbFrom(canvas);
    };

    try {
      for (const [i, k] of kept.entries()) {
        if (cancelExportRef.current) break;
        const len = k.end - k.start;
        const pos = positions(k.start, st);
        await Promise.all([seekTo(media.screen, pos.screen), media.avatar ? seekTo(media.avatar, Math.max(0, pos.avatar)) : null]);
        frame(k.start);
        const edStart = done;
        // O vídeo leva alguns décimos para começar a tocar: espera ele andar antes de gravar,
        // senão o começo de cada trecho sai congelado.
        void media.screen.play().catch(() => undefined);
        void media.avatar?.play().catch(() => undefined);
        const startedFrom = media.screen.currentTime;
        await new Promise<void>((resolve) => {
          const t0 = performance.now();
          const off = clock.onTick(() => {
            if (media.screen.currentTime > startedFrom + 0.005 || performance.now() - t0 > 2000) {
              off();
              resolve();
            }
          });
        });
        // Nunca depois do fim do trecho: com a tela travada no fim do arquivo, o trecho inteiro saía vazio.
        const s0 = Math.min(Math.max(k.start, media.screen.currentTime), k.end);
        if (recorder.state === "inactive" && i > 0) break;
        if (i === 0) recorder.start(1000);
        else recorder.resume();
        // Um quadro logo no começo de cada trecho: o arquivo sempre tem imagem, mesmo num trecho curto.
        frame(s0);
        const when = ctx.currentTime;
        const segLen = k.end - s0;
        planned += segLen;
        sources = scheduleAudio(
          ctx,
          dest,
          media,
          0,
          when,
          [{ start: s0, end: k.end, removed: false }],
          { voice: st.voiceVol, screen: st.screenVol },
          st,
        );
        await new Promise<void>((resolve) => {
          const off = clock.onTick(() => {
            const elapsed = ctx.currentTime - when;
            // O relógio do áudio manda: o trecho acaba quando o áudio dele terminou. Antes, o fim do
            // vídeo da tela também acabava o trecho, e uma tela que parava antes da hora (ou já
            // marcada como no fim) gerava um arquivo de meio segundo, só com áudio.
            const s = Math.min(k.end, Math.max(s0, media.screen.ended ? s0 + elapsed : media.screen.currentTime));
            if (cancelExportRef.current || recorder.state === "inactive" || elapsed >= segLen - 0.01 || elapsed > len + 1.5) {
              recorded += Math.min(elapsed, segLen);
              off();
              resolve();
              return;
            }
            // Se o vídeo da tela atrasar em relação ao áudio, alcança. Nunca no meio de um pulo: pular
            // de novo antes do anterior terminar deixava a imagem da tela parada até o fim do trecho.
            if (!media.screen.seeking && !media.screen.ended && s0 + elapsed - s > 0.5) media.screen.currentTime = s0 + elapsed;
            const p = positions(s, st);
            if (media.avatar && !media.avatar.seeking && p.avatar >= 0 && Math.abs(media.avatar.currentTime - p.avatar) > 0.25) {
              media.avatar.currentTime = p.avatar;
            }
            frame(s);
            setExporting(Math.min(1, (edStart + (s - k.start)) / totalLen));
          });
        });
        media.screen.pause();
        media.avatar?.pause();
        if (recorder.state === "recording") recorder.pause();
        done += len;
      }
      const blob = await new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: format.mimeType.split(";")[0] }));
        if (recorder.state === "inactive") resolve(new Blob(chunks, { type: format.mimeType.split(";")[0] }));
        else recorder.stop();
      });
      // Saiu incompleto (o navegador parou de gravar, ou um trecho acabou antes da hora): não guarda
      // um vídeo quebrado em "Meus vídeos". O console guarda os detalhes para investigar.
      const expected = planned;
      if (!cancelExportRef.current && (recorderError || recorded < expected - Math.max(1, expected * 0.02))) {
        console.error("exportação incompleta", {
          recorderError,
          recorded,
          expected,
          segments: kept.length,
          blobSize: blob.size,
          screen: { duration: media.screen.duration, currentTime: media.screen.currentTime, ended: media.screen.ended },
        });
        setExportError(
          `A exportação saiu incompleta (${formatClock(recorded * 1000)} de ${formatClock(expected * 1000)}). Tente de novo com esta aba aberta e na frente.`,
        );
        return;
      }
      if (!cancelExportRef.current && blob.size > 0) {
        const name = recordingFileName("estudio", new Date(), format.extension);
        const r = { url: URL.createObjectURL(blob), name, size: blob.size, blob, thumb: await (thumb ?? Promise.resolve(null)), durationMs: totalLen * 1000 };
        setResult(r);
        void store(r);
      }
    } catch (err) {
      console.error(err);
      setExportError("A exportação parou no meio. Tente de novo com esta aba aberta.");
    } finally {
      sources.forEach((s) => {
        try {
          s.stop();
        } catch {
          // já parou
        }
      });
      clock.dispose();
      silence.stop();
      track.stop();
      setExporting(null);
      void showAt(stateRef.current.t);
    }
  }, [media, pause, take.screenSize, avatarFrame, positions, scheduleAudio, showAt, store]);

  const discard = async () => {
    if (
      !result &&
      !(await dialog.confirm({
        title: "Descartar esta gravação?",
        message: "Ela ainda não foi exportada e fica só nesta aba. Se descartar, não volta.",
        confirmLabel: "Descartar",
        cancelLabel: "Continuar editando",
        tone: "danger",
      }))
    ) {
      return;
    }
    pause();
    props.onDiscard();
  };

  if (loadError) {
    return (
      <div className="space-y-3 rounded-3xl bg-white p-6 ring-1 ring-black/5">
        <p className="text-red-800">{loadError}</p>
        <button type="button" onClick={props.onDiscard} className="rounded-full bg-ink px-5 py-2.5 font-semibold text-white">
          Gravar de novo
        </button>
      </div>
    );
  }

  const busy = exporting !== null;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-4">
        <div className="overflow-hidden rounded-3xl bg-ink ring-1 ring-black/10">
          {media ? (
            <canvas ref={canvasRef} className="block h-auto w-full" />
          ) : (
            <div className="grid aspect-video place-items-center text-sm text-white/80">Abrindo a gravação…</div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => (playing ? pause() : void play())}
            disabled={!media || busy}
            className="rounded-full bg-ink px-5 py-2.5 font-semibold text-white disabled:opacity-50"
          >
            {playing ? "❚❚ Pausar" : "▶ Tocar"}
          </button>
          <span className="font-mono text-sm tabular-nums text-stone-600">
            {formatClock(t * 1000)} / {formatClock(total * 1000)}
          </span>
          <span className="text-xs text-muted">(gravado: {formatClock(duration * 1000)})</span>
        </div>

        {/* Linha do tempo */}
        <div className="space-y-2 rounded-3xl bg-white p-4 ring-1 ring-black/5">
          <div
            role="slider"
            aria-label="Linha do tempo"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(sourceNow)}
            tabIndex={0}
            onClick={onTimelineClick}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight") seekEdited(t + 1);
              if (e.key === "ArrowLeft") seekEdited(t - 1);
            }}
            className="relative h-12 cursor-pointer overflow-hidden rounded-xl bg-stone-100"
          >
            {segments.map((s, i) => (
              <div
                key={`${s.start}-${i}`}
                className={`absolute inset-y-0 border-r-2 border-white ${
                  s.removed
                    ? "bg-[repeating-linear-gradient(45deg,#fecaca_0,#fecaca_6px,#fee2e2_6px,#fee2e2_12px)]"
                    : i === currentIndex
                      ? "bg-brand-2/35"
                      : "bg-brand-2/20"
                }`}
                style={{ left: `${(s.start / duration) * 100}%`, width: `${((s.end - s.start) / duration) * 100}%` }}
                title={s.removed ? "Trecho cortado" : "Trecho mantido"}
              />
            ))}
            <div className="absolute inset-y-0 w-0.5 bg-rose-600" style={{ left: `${(sourceNow / duration) * 100}%` }} />
          </div>
          <div className="flex flex-wrap gap-2 text-sm">
            <button type="button" onClick={split} disabled={busy} className="rounded-full bg-white px-3 py-1.5 ring-1 ring-black/10 disabled:opacity-50">
              ✂ Dividir aqui
            </button>
            <button
              type="button"
              onClick={toggleCurrent}
              disabled={busy || currentIndex < 0}
              className="rounded-full bg-white px-3 py-1.5 ring-1 ring-black/10 disabled:opacity-50"
            >
              {segments[currentIndex]?.removed ? "↺ Manter este trecho" : "🗑 Cortar este trecho"}
            </button>
            <button type="button" onClick={cutBefore} disabled={busy} className="rounded-full bg-white px-3 py-1.5 ring-1 ring-black/10 disabled:opacity-50">
              ⇤ Cortar o começo até aqui
            </button>
            <button type="button" onClick={cutAfter} disabled={busy} className="rounded-full bg-white px-3 py-1.5 ring-1 ring-black/10 disabled:opacity-50">
              Cortar daqui até o fim ⇥
            </button>
            <button type="button" onClick={cutSilences} disabled={busy || !media} className="rounded-full bg-white px-3 py-1.5 ring-1 ring-black/10 disabled:opacity-50">
              ✂ Cortar pausas longas
            </button>
            <button
              type="button"
              onClick={() => {
                setSegments(initialSegments(duration));
                setSilenceNote(null);
              }}
              disabled={busy}
              className="rounded-full px-3 py-1.5 text-stone-600 disabled:opacity-50"
            >
              Desfazer todos os cortes
            </button>
          </div>
          {silenceNote && <p className="text-xs text-emerald-800">{silenceNote}</p>}
          <p className="text-xs text-muted">
            Clique na linha para ir a um ponto. “Dividir aqui” separa o trecho em dois; depois corte o que não quer. Trechos
            riscados não entram no vídeo.
          </p>
        </div>

        <label className="block max-w-md space-y-1 text-sm">
          <span className="font-semibold">Nome do vídeo</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            disabled={busy || save.kind === "saving"}
            className="w-full rounded-xl border border-black/10 bg-white px-3 py-2"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void exportVideo()}
            disabled={!media || busy || total <= 0 || processing}
            className="bg-brand rounded-full px-6 py-3 font-semibold text-white shadow-lg disabled:opacity-50"
          >
            {busy ? `Exportando… ${Math.round((exporting ?? 0) * 100)}%` : "⬇ Exportar o vídeo"}
          </button>
          {busy && (
            <button type="button" onClick={() => (cancelExportRef.current = true)} className="rounded-full bg-white px-4 py-2.5 text-sm ring-1 ring-black/10">
              Cancelar
            </button>
          )}
          {result && (
            <a href={result.url} download={result.name} className="rounded-full bg-emerald-600 px-6 py-3 font-semibold text-white">
              ⬇ Baixar ({(result.size / 1024 / 1024).toFixed(1)} MB, {result.name.endsWith("mp4") ? "MP4" : "WebM"})
            </a>
          )}
          <button type="button" onClick={() => void discard()} disabled={busy} className="rounded-full px-4 py-2.5 text-sm text-stone-600 disabled:opacity-50">
            Gravar outro
          </button>
        </div>
        {busy && (
          <p className="text-xs text-muted">
            A exportação toca o vídeo editado do começo ao fim ({formatClock(total * 1000)}). Deixe esta aba aberta.
          </p>
        )}
        {exportError && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{exportError}</p>}
        {save.kind === "saving" && (
          <div className="space-y-1 text-sm text-stone-600" role="status">
            <p>Guardando em Meus vídeos… {Math.round(save.progress * 100)}%</p>
            <div className="h-1.5 max-w-md overflow-hidden rounded-full bg-stone-200">
              <div className="h-full bg-brand-2 transition-[width]" style={{ width: `${Math.round(save.progress * 100)}%` }} />
            </div>
          </div>
        )}
        {save.kind === "saved" && (
          <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800" role="status">
            Guardado em <a href="/conta#videos" className="font-semibold underline">Meus vídeos</a>, na Minha área.
          </p>
        )}
        {save.kind === "error" && result && (
          <p className="flex flex-wrap items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
            {save.message}
            <button type="button" onClick={() => void store(result)} className="rounded-full bg-white px-3 py-1 text-xs font-semibold ring-1 ring-red-200">
              Tentar de novo
            </button>
          </p>
        )}
        {result && <video src={result.url} controls playsInline className="w-full rounded-3xl ring-1 ring-black/10" />}
      </div>

      <div className="space-y-4">
        <fieldset disabled={busy} className="space-y-4 rounded-3xl bg-white p-4 ring-1 ring-black/5 disabled:opacity-60">
          <LayoutControls layout={layout} onChange={setLayout} />
        </fieldset>
        <fieldset disabled={busy} className="space-y-4 rounded-3xl bg-white p-4 ring-1 ring-black/5 disabled:opacity-60">
          <div className="space-y-2 text-sm">
            <span className="font-semibold">Voz no vídeo</span>
            {dropNote && <p className="text-xs text-amber-800">{dropNote}</p>}
            {media?.avatarVoice ? (
              <div className="grid gap-1.5">
                <label className="flex items-start gap-2">
                  <input type="radio" name="voz" checked={voiceSource === "avatar"} onChange={() => setVoiceSource("avatar")} className="mt-1" />
                  <span>
                    Sincronizada com a boca <span className="text-xs text-muted">(recomendado)</span>
                    <span className="block text-xs text-muted">A sua voz como voltou do avatar: a boca e a voz saem sempre juntas.</span>
                  </span>
                </label>
                <label className="flex items-start gap-2">
                  <input type="radio" name="voz" checked={voiceSource === "mic"} onChange={() => setVoiceSource("mic")} className="mt-1" />
                  <span>
                    Microfone original
                    <span className="block text-xs text-muted">
                      Som do seu microfone, alinhado com a boca pela medida
                      {align !== null ? ` (${align.toFixed(2).replace(".", ",")} s de atraso)` : " (não deu para medir: usamos 0,5 s)"}.
                    </span>
                  </span>
                </label>
              </div>
            ) : (
              <p className="text-xs text-muted">
                {take.avatar
                  ? "A voz que volta do avatar não veio nesta gravação: usamos o microfone, com a boca alinhada pela medida."
                  : "Sem vídeo ao vivo do avatar nesta gravação: a voz é a do microfone."}
              </p>
            )}
            {take.avatar && (
              <div className="space-y-1.5 rounded-2xl bg-stone-50 p-3">
                <span className="text-xs font-semibold">Sincronia da boca</span>
                {lipStatus.kind === "measuring" && (
                  <p className="text-xs text-muted" role="status">
                    Medindo pela boca do avatar… {Math.round(lipStatus.progress * 100)}%
                  </p>
                )}
                {lipStatus.kind === "done" && (
                  <p className="text-xs text-emerald-800">
                    {(() => {
                      const k = voiceSource === "mic" ? lip.mic : lip.avatar;
                      if (k === null) return "Nesta voz não deu para medir pela boca: usamos a medida pelo áudio.";
                      const ms = Math.round(Math.abs(k) * 100) / 100;
                      return ms < 0.05
                        ? "Medida pela boca: já estava sincronizada."
                        : `Medida pela boca: a boca vinha ${String(ms.toFixed(2)).replace(".", ",")} s ${k < 0 ? "antes" : "depois"} da voz. Corrigido.`;
                    })()}
                  </p>
                )}
                {lipStatus.kind === "failed" && (
                  <p className="text-xs text-amber-800">Não deu para ler a boca do avatar: usamos a medida pelo áudio. Ajuste abaixo se precisar.</p>
                )}
                <label className="block space-y-1">
                  <span className="text-xs font-medium">Ajuste fino</span>
                  <input type="range" min={-1} max={1} step={0.02} value={lag} onChange={(e) => setLag(Number(e.target.value))} className="w-full" />
                  <span className="block text-xs text-muted">
                    {lag === 0 ? "Sem ajuste." : `${lag > 0 ? "+" : ""}${lag.toFixed(2).replace(".", ",")} s.`} Se a boca vier antes da voz, puxe para a
                    esquerda; se vier depois, para a direita.
                  </span>
                </label>
                {lipStatus.kind !== "measuring" && (
                  <button type="button" onClick={() => void measureLip()} className="text-xs text-brand-2 underline">
                    Medir de novo pela boca
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="space-y-1.5 text-sm">
            <span className="font-semibold">Melhorar o áudio</span>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={enhance.denoise} onChange={(e) => setEnhance((x) => ({ ...x, denoise: e.target.checked }))} className="mt-1" />
              <span>
                Redução de ruído com IA
                <span className="block text-xs text-muted">
                  {take.voiceDenoised ? "A voz já passou pela IA na gravação; ligue para limpar mais." : "Tira ventilador, teclado, eco leve e barulho de fundo."}
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={enhance.polish} onChange={(e) => setEnhance((x) => ({ ...x, polish: e.target.checked }))} className="mt-1" />
              <span>
                Voz de estúdio
                <span className="block text-xs text-muted">Corta graves abafados, equaliza, comprime e deixa o volume no padrão.</span>
              </span>
            </label>
            {processing && <p className="text-xs text-muted" role="status">Tratando o áudio…</p>}
            {fxNote && <p className="text-xs text-amber-800">{fxNote}</p>}
          </div>
          <label className="block space-y-1 text-sm">
            <span className="font-semibold">Volume da sua voz</span>
            <input type="range" min={0} max={2} step={0.05} value={voiceVol} onChange={(e) => setVoiceVol(Number(e.target.value))} className="w-full" />
          </label>
          {take.screenAudio && (
            <label className="block space-y-1 text-sm">
              <span className="font-semibold">Volume do som da tela</span>
              <input type="range" min={0} max={1.5} step={0.05} value={screenVol} onChange={(e) => setScreenVol(Number(e.target.value))} className="w-full" />
            </label>
          )}
        </fieldset>
        <p className="rounded-3xl bg-stone-50 p-4 text-xs text-stone-600">
          A gravação fica só nesta aba até você exportar. Se fechar ou recarregar a página, ela se perde.
        </p>
        {dialog.element}
      </div>
    </div>
  );
}
