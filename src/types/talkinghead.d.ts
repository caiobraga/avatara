// O TalkingHead (MIT) não traz tipos. Usamos só uma parte pequena da API.
declare module "@met4citizen/talkinghead" {
  export class TalkingHead {
    constructor(node: HTMLElement, options?: Record<string, unknown>);
    audioCtx: AudioContext;
    lipsync: Record<string, unknown>;
    armature: import("three").Object3D | null;
    renderer: import("three").WebGLRenderer;
    scene: import("three").Scene;
    camera: import("three").Camera;
    showAvatar(avatar: Record<string, unknown>, onprogress?: ((ev: ProgressEvent) => void) | null): Promise<void>;
    speakAudio(r: Record<string, unknown>, opt?: Record<string, unknown>): void;
    stopSpeaking(): void;
    setMood(mood: string): void;
    setView(view: string, opt?: Record<string, unknown>): void;
    start(): void;
    stop(): void;
    dispose(): void;
  }
}

declare module "@met4citizen/talkinghead/modules/lipsync-pt_br.mjs" {
  export class LipsyncPt_br {
    preProcessText(s: string): string;
    wordsToVisemes(w: string): { words: string; visemes: string[]; times: number[]; durations: number[] };
  }
}
