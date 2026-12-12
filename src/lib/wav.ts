/**
 * No navegador: tira o áudio de um arquivo (áudio ou vídeo) e devolve um WAV
 * mono de 16 bits, com até `maxSeconds`. Serve de amostra para clonar a voz.
 */
export async function toWav(file: Blob, maxSeconds: number, rate = 22_050): Promise<{ wav: Blob; seconds: number } | null> {
  try {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    await ctx.close();
    const seconds = Math.min(decoded.duration, maxSeconds);
    const offline = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const pcm = (await offline.startRendering()).getChannelData(0);
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const text = (at: number, s: string) => [...s].forEach((ch, i) => out.setUint8(at + i, ch.charCodeAt(0)));
    text(0, "RIFF");
    out.setUint32(4, 36 + pcm.length * 2, true);
    text(8, "WAVE");
    text(12, "fmt ");
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, 1, true);
    out.setUint32(24, rate, true);
    out.setUint32(28, rate * 2, true);
    out.setUint16(32, 2, true);
    out.setUint16(34, 16, true);
    text(36, "data");
    out.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return { wav: new Blob([out.buffer], { type: "audio/wav" }), seconds };
  } catch {
    return null;
  }
}
