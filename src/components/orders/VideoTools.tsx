"use client";

/**
 * Ferramentas do vídeo pronto, na página do pedido:
 * - SpeechEditForm: "Mudar a fala". O criador escreve outra fala e o mesmo
 *   avatar grava de novo, num pedido novo; paga só os minutos da fala nova.
 * - VideoEditor: cortar o começo e o fim, pôr legenda e música, no navegador.
 *   Não grava de novo nem cobra: toca o vídeo num canvas e regrava o canvas
 *   com o áudio misturado (MediaRecorder), do ponto de início ao de fim.
 */
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { editSpeechAction, type FormState } from "@/app/actions";
import { FormError, submitWith } from "@/components/client";
import { buttonClass, fileInputClass, hintClass, labelClass, textareaClass } from "@/components/kit";

/** Igual a lib/pricing.ts: 2,5 palavras por segundo, no mínimo 5 s, minutos arredondados para cima. */
function minutesOf(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const seconds = Math.max(5, Math.round(words / 2.5));
  return Math.max(1, Math.ceil(seconds / 60));
}

const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function SpeechEditForm({
  orderId,
  fala,
  perMinuteCents,
}: {
  orderId: string;
  fala: string;
  /** O minuto do vídeo no uso próprio (minuto de plataforma do provedor), em centavos. */
  perMinuteCents: number;
}) {
  const [state, action, pending] = useActionState<FormState, FormData>(editSpeechAction, null);
  const [text, setText] = useState(fala);
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const minutes = minutesOf(text);
  // O piso de uma cobrança Pix (MIN_CHARGE_CENTS) é R$ 1,00.
  const price = Math.max(100, minutes * perMinuteCents);
  return (
    <form action={action} onSubmit={submitWith(action)} className="grid gap-3">
      <input type="hidden" name="fromOrderId" value={orderId} />
      <label className="grid gap-1.5">
        <span className={labelClass}>O que o avatar fala</span>
        <textarea
          name="fala"
          value={text}
          onChange={(e) => setText(e.currentTarget.value)}
          rows={6}
          maxLength={6000}
          className={textareaClass}
        />
      </label>
      <p className={hintClass}>
        {words} palavras · cerca de {minutes === 1 ? "1 minuto" : `${minutes} minutos`} ·{" "}
        <strong className="text-ink tabular-nums">{brl(price)}</strong> no Pix. O vídeo de agora continua aqui.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending || text.trim() === fala.trim()} aria-busy={pending} className={buttonClass("primary", "sm")}>
          {pending ? "Criando o pedido…" : `Gravar com esta fala e pagar ${brl(price)}`}
        </button>
        <FormError message={state?.error} />
      </div>
    </form>
  );
}

/** Pedaços da legenda: até 5 palavras cada, com a posição da primeira palavra. */
function captionChunks(text: string): { start: number; words: string }[] {
  const all = text.trim().split(/\s+/).filter(Boolean);
  const out: { start: number; words: string }[] = [];
  for (let i = 0; i < all.length; i += 5) out.push({ start: i, words: all.slice(i, i + 5).join(" ") });
  return out;
}

/** O formato que este navegador grava, preferindo MP4 (abre em qualquer celular). */
function recorderType(): { mime: string; ext: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  const options = [
    { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4" },
    { mime: "video/mp4", ext: "mp4" },
    { mime: "video/webm;codecs=vp9,opus", ext: "webm" },
    { mime: "video/webm", ext: "webm" },
  ];
  return options.find((o) => MediaRecorder.isTypeSupported(o.mime)) ?? null;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function VideoEditor({
  src: sourceUrl,
  captionText,
  onSave,
}: {
  /** O vídeo pela nossa origem (o canvas só grava vídeo da mesma origem). */
  src: string;
  captionText: string;
  /** Com ele, depois de exportar aparece "Salvar no site": recebe o arquivo e a duração. */
  onSave?: (file: Blob, seconds: number) => Promise<string | null>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const musicRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const audio = useRef<{ ctx: AudioContext; voice: GainNode; music: GainNode; out: MediaStreamAudioDestinationNode } | null>(
    null,
  );
  const [src, setSrc] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [captionSource, setCaptionSource] = useState(captionText);
  // Sem roteiro (uma gravação), a legenda começa desligada até a pessoa escrever o texto.
  const [captions, setCaptions] = useState(captionText.trim().length > 0);
  const [musicUrl, setMusicUrl] = useState<string | null>(null);
  const [musicVolume, setMusicVolume] = useState(0.25);
  const [busy, setBusy] = useState<"preview" | "export" | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<{ url: string; ext: string; blob: Blob; seconds: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chunks = useMemo(() => captionChunks(captionSource), [captionSource]);
  const totalWords = chunks.length ? chunks[chunks.length - 1].start + chunks[chunks.length - 1].words.split(" ").length : 0;

  // O vídeo inteiro vem como arquivo local: pela nossa origem, o canvas pode ser gravado.
  useEffect(() => {
    let url: string | null = null;
    fetch(sourceUrl)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        url = URL.createObjectURL(b);
        setSrc(url);
      })
      .catch(() => setLoadError(true));
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [sourceUrl]);

  useEffect(() => () => {
    if (musicUrl) URL.revokeObjectURL(musicUrl);
  }, [musicUrl]);
  useEffect(() => () => {
    if (result) URL.revokeObjectURL(result.url);
  }, [result]);
  useEffect(() => {
    if (audio.current) audio.current.music.gain.value = musicVolume;
  }, [musicVolume]);

  /** Desenha o quadro atual com a legenda do momento. */
  function draw() {
    const v = videoRef.current;
    const c = canvasRef.current;
    const g = c?.getContext("2d");
    if (!v || !c || !g || !v.videoWidth) return;
    if (c.width !== v.videoWidth) c.width = v.videoWidth;
    if (c.height !== v.videoHeight) c.height = v.videoHeight;
    g.drawImage(v, 0, 0, c.width, c.height);
    if (!captions || !totalWords || !duration) return;
    // A fala ocupa o vídeo inteiro: a palavra do momento sai da proporção do tempo.
    const word = Math.floor((v.currentTime / duration) * totalWords);
    const chunk = [...chunks].reverse().find((ch) => ch.start <= word);
    if (!chunk) return;
    const size = Math.round(c.width * 0.055);
    g.font = `700 ${size}px system-ui, -apple-system, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const y = c.height * 0.72;
    const w = Math.min(c.width * 0.9, g.measureText(chunk.words).width + size);
    g.fillStyle = "rgba(0,0,0,0.6)";
    g.beginPath();
    g.roundRect((c.width - w) / 2, y - size * 0.85, w, size * 1.7, size * 0.4);
    g.fill();
    g.fillStyle = "#fff";
    g.fillText(chunk.words, c.width / 2, y, c.width * 0.86);
  }

  // Redesenha ao mexer nos controles (com o vídeo parado).
  useEffect(() => {
    if (!busy) draw();
  });

  /** O áudio passa pelo WebAudio: a voz e a música vão para a caixa de som e para a gravação. */
  function ensureAudio() {
    if (audio.current) return audio.current;
    const v = videoRef.current!;
    const m = musicRef.current!;
    const ctx = new AudioContext();
    const out = ctx.createMediaStreamDestination();
    const voice = ctx.createGain();
    const music = ctx.createGain();
    music.gain.value = musicVolume;
    ctx.createMediaElementSource(v).connect(voice);
    ctx.createMediaElementSource(m).connect(music);
    for (const n of [voice, music]) {
      n.connect(ctx.destination);
      n.connect(out);
    }
    audio.current = { ctx, voice, music, out };
    return audio.current;
  }

  /** Toca de `start` a `end`, desenhando cada quadro; com `record`, grava o canvas. */
  async function run(record: boolean) {
    const v = videoRef.current;
    const m = musicRef.current;
    const c = canvasRef.current;
    if (!v || !m || !c) return;
    setError(null);
    const type = record ? recorderType() : null;
    if (record && !type) {
      setError("Este navegador não exporta vídeo. Use o Chrome, o Edge ou o Safari atualizado.");
      return;
    }
    const a = ensureAudio();
    await a.ctx.resume();
    setBusy(record ? "export" : "preview");
    setProgress(0);
    v.currentTime = start;
    await new Promise((r) => v.addEventListener("seeked", r, { once: true }));
    m.currentTime = 0;
    let recorder: MediaRecorder | null = null;
    const parts: Blob[] = [];
    if (record && type) {
      const stream = new MediaStream([...c.captureStream(30).getVideoTracks(), ...a.out.stream.getAudioTracks()]);
      recorder = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: 6_000_000 });
      recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
      recorder.start(250);
    }
    await v.play();
    if (musicUrl) await m.play().catch(() => {});
    await new Promise<void>((resolve) => {
      const tick = () => {
        draw();
        setProgress(Math.min(1, (v.currentTime - start) / Math.max(0.1, end - start)));
        if (v.currentTime >= end || v.ended || v.paused) return resolve();
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    v.pause();
    m.pause();
    if (recorder && type) {
      const done = new Promise((r) => recorder.addEventListener("stop", r, { once: true }));
      recorder.stop();
      await done;
      const blob = new Blob(parts, { type: type.mime.split(";")[0] });
      setSaved(null);
      setResult({ url: URL.createObjectURL(blob), ext: type.ext, blob, seconds: end - start });
    }
    setBusy(null);
  }

  if (loadError) return <p className={hintClass}>Não deu para abrir o vídeo no editor agora. Recarregue a página.</p>;
  if (!src) return <p className={hintClass}>Abrindo o vídeo no editor…</p>;

  return (
    <div className="grid gap-4">
      {/* O vídeo e a música tocam escondidos: o que se vê (e o que se grava) é o canvas. */}
      <video
        ref={videoRef}
        src={src}
        playsInline
        preload="auto"
        className="hidden"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setDuration(d);
          setEnd(d);
        }}
        onLoadedData={() => draw()}
        onSeeked={() => !busy && draw()}
      />
      <audio ref={musicRef} src={musicUrl ?? undefined} loop preload="auto" className="hidden" />
      <canvas
        ref={canvasRef}
        className="mx-auto aspect-[9/16] w-full max-w-[260px] rounded-3xl bg-black shadow-[0_20px_50px_-25px_rgba(12,13,20,0.6)]"
        aria-label="Prévia do vídeo editado"
      />

      <fieldset className="grid gap-3" disabled={busy !== null}>
        <legend className={labelClass}>Cortar</legend>
        <label className="grid gap-1 text-sm">
          <span className="flex justify-between text-muted">
            Começa em <span className="tabular-nums text-ink">{fmt(start)}</span>
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, duration - 1)}
            step={0.1}
            value={start}
            onChange={(e) => {
              const s = Math.min(Number(e.currentTarget.value), end - 1);
              setStart(s);
              if (videoRef.current) videoRef.current.currentTime = s;
            }}
          />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="flex justify-between text-muted">
            Termina em <span className="tabular-nums text-ink">{fmt(end)}</span>
          </span>
          <input
            type="range"
            min={1}
            max={duration}
            step={0.1}
            value={end}
            onChange={(e) => {
              const v = Math.max(Number(e.currentTarget.value), start + 1);
              setEnd(v);
              if (videoRef.current) videoRef.current.currentTime = v;
            }}
          />
        </label>
      </fieldset>

      <fieldset className="grid gap-3" disabled={busy !== null}>
        <legend className={labelClass}>Legenda e música</legend>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={captions} onChange={(e) => setCaptions(e.currentTarget.checked)} />
          Mostrar a legenda com a fala
        </label>
        {captions && (
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted">Texto da legenda (o que é falado; ela passa no ritmo do vídeo)</span>
            <textarea
              value={captionSource}
              onChange={(e) => setCaptionSource(e.currentTarget.value)}
              rows={3}
              maxLength={6000}
              className={textareaClass}
            />
          </label>
        )}
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted">Música de fundo (opcional, um arquivo seu: use só música que você pode usar)</span>
          <input
            type="file"
            accept="audio/*"
            className={fileInputClass}
            onChange={(e) => {
              const f = e.currentTarget.files?.[0];
              setMusicUrl(f ? URL.createObjectURL(f) : null);
            }}
          />
        </label>
        {musicUrl && (
          <label className="grid gap-1 text-sm">
            <span className="text-muted">Volume da música</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={musicVolume}
              onChange={(e) => setMusicVolume(Number(e.currentTarget.value))}
            />
          </label>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy !== null} onClick={() => run(false)} className={buttonClass("ghost", "sm")}>
          {busy === "preview" ? "Tocando…" : "Ver a prévia"}
        </button>
        <button type="button" disabled={busy !== null} onClick={() => run(true)} className={buttonClass("primary", "sm")}>
          {busy === "export" ? `Exportando… ${Math.round(progress * 100)}%` : "Exportar o vídeo editado"}
        </button>
        {result && (
          <a href={result.url} download={`video-editado.${result.ext}`} className={buttonClass("brand", "sm")}>
            Baixar o vídeo editado
          </a>
        )}
        {result && onSave && (
          <button
            type="button"
            disabled={saving || saved !== null}
            onClick={async () => {
              setSaving(true);
              setError(null);
              const failed = await onSave(result.blob, result.seconds);
              setSaving(false);
              if (failed) setError(failed);
              else setSaved("Salvo: esta versão substituiu o vídeo da gravação.");
            }}
            className={buttonClass("ghost", "sm")}
          >
            {saving ? "Salvando…" : saved ? "Salvo" : "Salvar no site"}
          </button>
        )}
      </div>
      {saved && <p className="text-sm text-emerald-700">{saved}</p>}
      {error && <p className="text-sm text-rose-700">{error}</p>}
      <p className={hintClass}>
        Grátis. A exportação toca o vídeo do início ao fim do corte, então leva o tempo do vídeo; deixe esta aba aberta.
      </p>
    </div>
  );
}

/**
 * "Editar" na lista de vídeos: o editor só abre (e só baixa o vídeo) depois do
 * toque, para a página não carregar todos os vídeos de uma vez.
 */
export function VideoEditButton({ orderId, captionText }: { orderId: string; captionText: string }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={buttonClass("ghost", "sm")}>
        Editar
      </button>
    );
  }
  return (
    <div className="w-full rounded-2xl bg-white p-4 ring-1 ring-black/5">
      <VideoEditor src={`/api/orders/${orderId}/video`} captionText={captionText} />
    </div>
  );
}

