"use client";

import { useEffect, useRef } from "react";
import type { LiveAvatarLook } from "@/lib/looks";

/**
 * Avatar 3D que fala português no navegador, sem API paga:
 * - TalkingHead (MIT) anima rosto, corpo, piscadas e leitura labial;
 * - o módulo pt-BR do TalkingHead converte cada palavra em visemas;
 * - a voz é a do próprio navegador (speechSynthesis, pt-BR).
 * O navegador não informa o tempo de cada palavra, então estimamos pela
 * quantidade de visemas e recalibramos a cada frase com a duração real.
 */

export interface AvatarApi {
  /** Chame dentro de um clique: libera áudio e voz no iOS/Safari. */
  unlock(): void;
  say(text: string, onSentence?: (sentence: string) => void): Promise<void>;
  stop(): void;
  hasVoice: boolean;
  /** Captura o próximo quadro do avatar como PNG (para a vitrine). */
  snapshot(): Promise<string>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Vozes femininas pt-BR conhecidas, da melhor para a pior. Vozes "de brincadeira"
// do macOS (Grandma, Rocko...) e masculinas ficam de fora: o avatar é feminino.
const PREFERRED = [
  /Francisca/i,
  /Thalita/i,
  /Google português do Brasil/i,
  /Luciana/i,
  /Fernanda/i,
  /Maria/i,
  /Flo\b/i,
  /Sandy/i,
  /Shelley/i,
];
const AVOID = /Grandma|Grandpa|Rocko|Eddy|Reed|Antonio|Daniel|Felipe|Cadu|Faber|Jeff/i;

async function ptBrVoice(): Promise<SpeechSynthesisVoice | undefined> {
  if (typeof speechSynthesis === "undefined") return undefined;
  let vs = speechSynthesis.getVoices();
  for (let i = 0; !vs.length && i < 20; i++) {
    await sleep(100);
    vs = speechSynthesis.getVoices();
  }
  const pt = vs.filter((v) => v.lang.replace("_", "-").toLowerCase() === "pt-br");
  for (const re of PREFERRED) {
    const hit = pt.find((v) => re.test(v.name));
    if (hit) return hit;
  }
  return pt.find((v) => !AVOID.test(v.name)) ?? pt[0];
}

/**
 * Recolore uma textura mantendo luz, sombra e transparência: cada pixel vira a
 * cor alvo, mais clara ou mais escura conforme a luminância original.
 */
function recolorTexture(
  tex: import("three").Texture,
  hex: string,
  contrast: number,
): import("three").Texture | null {
  const img = tex.image as CanvasImageSource & { width: number; height: number };
  if (!img?.width) return null;
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const lum = (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
    const shade = 1 - contrast / 2 + contrast * lum;
    px[i] = Math.min(255, r * shade);
    px[i + 1] = Math.min(255, g * shade);
    px[i + 2] = Math.min(255, b * shade);
  }
  ctx.putImageData(data, 0, 0);
  const out = tex.clone();
  out.image = canvas;
  out.needsUpdate = true;
  return out;
}

/** Veste o modelo base com a roupa e o cabelo de cada influenciador. */
function applyLook(root: import("three").Object3D, look: LiveAvatarLook) {
  root.traverse((obj) => {
    const mesh = obj as import("three").Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats as import("three").MeshStandardMaterial[]) {
      const name = `${m.name} ${mesh.name}`.toLowerCase();
      let target: string | undefined;
      let contrast = 0.8;
      if (look.outfit && /suit|cloth|shirt|dress|top/.test(name)) {
        target = look.outfit;
        contrast = 0.7;
      } else if (look.hair && /hair|ponytail|bob|braid/.test(name)) {
        target = look.hair;
        contrast = 1.1;
      } else if (look.hair && /eyebrow/.test(name)) {
        m.color?.set(look.hair);
        continue;
      }
      if (!target) continue;
      const recolored = m.map ? recolorTexture(m.map, target, contrast) : null;
      if (recolored) {
        m.map = recolored;
        m.color?.set("#ffffff");
      } else {
        m.color?.set(target);
      }
      m.needsUpdate = true;
    }
  });
}

export default function TalkingAvatar({
  modelUrl,
  look,
  pitch = 1,
  rate = 1,
  onReady,
  onError,
  className = "h-full w-full",
}: {
  modelUrl: string;
  look: LiveAvatarLook;
  pitch?: number;
  rate?: number;
  onReady?: (api: AvatarApi) => void;
  onError?: (message: string) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const lookKey = JSON.stringify(look);

  useEffect(() => {
    let disposed = false;
    let head: import("@met4citizen/talkinghead").TalkingHead | null = null;
    const live: SpeechSynthesisUtterance[] = []; // o Chrome perde o onend se a fala for coletada
    let msPerUnit = 75;
    let cancelled = false;

    (async () => {
      try {
        const [{ TalkingHead }, { LipsyncPt_br }] = await Promise.all([
          import("@met4citizen/talkinghead"),
          import("@met4citizen/talkinghead/modules/lipsync-pt_br.mjs"),
        ]);
        if (disposed || !box.current) return;
        head = new TalkingHead(box.current, {
          lipsyncModules: [],
          lipsyncLang: "pt_br",
          cameraView: "upper",
          cameraY: 0.5,
          cameraDistance: 0.8,
          cameraRotateEnable: false,
          cameraZoomEnable: false,
          cameraPanEnable: false,
          avatarMood: "happy",
          modelFPS: 30,
        });
        const lip = new LipsyncPt_br();
        head.lipsync.pt_br = lip; // evita o import() dinâmico, que o bundler não resolve
        await head.showAvatar({
          url: modelUrl,
          body: "F",
          lipsyncLang: "pt_br",
          avatarMood: "happy",
        });
        if (disposed) return;
        if (head.armature) applyLook(head.armature, JSON.parse(lookKey));
        const voice = await ptBrVoice();
        if (disposed) return; // desmontado enquanto procurava a voz
        const h = head;

        const speakSentence = (s: string) =>
          new Promise<void>((resolve) => {
            const words = s.split(/\s+/).filter(Boolean);
            if (!words.length || cancelled) return resolve();
            const units = words.map((w) => {
              const v = lip.wordsToVisemes(w);
              return v.visemes.length ? v.times.at(-1)! + v.durations.at(-1)! : 1;
            });
            const gap = 1.2;
            const totalUnits = units.reduce((a, b) => a + b + gap, 0);
            const startLips = () => {
              const wtimes: number[] = [];
              const wdurations: number[] = [];
              let t = 0;
              for (const x of units) {
                wtimes.push(t);
                wdurations.push(x * msPerUnit);
                t += (x + gap) * msPerUnit;
              }
              // Áudio mudo do tamanho da frase: é o relógio da animação.
              const ctx = h.audioCtx;
              const buf = ctx.createBuffer(1, Math.ceil((ctx.sampleRate * (t + 200)) / 1000), ctx.sampleRate);
              h.stopSpeaking();
              h.speakAudio({ audio: buf, words, wtimes, wdurations }, { lipsyncLang: "pt_br" });
            };
            if (!voice) {
              // Sem voz pt-BR no aparelho: só a boca e a legenda.
              startLips();
              setTimeout(resolve, totalUnits * msPerUnit + 300);
              return;
            }
            const u = new SpeechSynthesisUtterance(s);
            u.lang = "pt-BR";
            u.voice = voice;
            u.pitch = pitch;
            u.rate = rate;
            live.push(u);
            let t0 = 0;
            u.onstart = () => {
              t0 = performance.now();
              startLips();
            };
            const done = () => {
              const real = performance.now() - t0;
              if (t0 && real > 300) {
                msPerUnit = Math.min(140, Math.max(45, 0.6 * msPerUnit + (0.4 * real) / totalUnits));
              }
              h.stopSpeaking();
              live.splice(live.indexOf(u), 1);
              resolve();
            };
            u.onend = done;
            u.onerror = done;
            speechSynthesis.speak(u);
          });

        onReady?.({
          hasVoice: Boolean(voice),
          unlock() {
            void h.audioCtx.resume();
            if (typeof speechSynthesis !== "undefined") {
              speechSynthesis.cancel();
              speechSynthesis.speak(new SpeechSynthesisUtterance(""));
            }
          },
          async say(text, onSentence) {
            cancelled = false;
            const clean = lip.preProcessText(text);
            const sentences = clean.match(/[^.!?…]+[.!?…]*/g) ?? [clean];
            for (const s of sentences) {
              if (cancelled) break;
              onSentence?.(s.trim());
              await speakSentence(s.trim());
            }
          },
          stop() {
            cancelled = true;
            if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
            h.stopSpeaking();
          },
          snapshot() {
            // O canvas só tem a imagem logo depois de um quadro desenhado:
            // capturamos dentro do próprio render do TalkingHead.
            return new Promise<string>((resolve) => {
              const r = h.renderer;
              const original = r.render;
              r.render = function (this: typeof r, ...args: Parameters<typeof original>) {
                original.apply(this, args);
                r.render = original;
                resolve(r.domElement.toDataURL("image/png"));
              } as typeof original;
              // Desenha já um quadro (funciona mesmo com a aba em segundo plano).
              r.render(h.scene, h.camera);
            });
          },
        });
      } catch (err) {
        console.error("avatar", err);
        if (!disposed) onError?.("Não deu para carregar o avatar 3D neste aparelho.");
      }
    })();

    return () => {
      disposed = true;
      cancelled = true;
      if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
      head?.stop();
      head?.dispose();
    };
  }, [modelUrl, lookKey, pitch, rate, onReady, onError]);

  return <div ref={box} className={className} />;
}
