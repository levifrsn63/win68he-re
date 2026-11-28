import type { Keyboard } from "./hid";

/** Streams 16 log-spaced loudness bands (0..255) to the keyboard at ~30 Hz. Returns a stop function. */
export async function streamAudio(dev: Keyboard, source: "system" | "mic"): Promise<() => void> {
  const media = source === "mic"
    ? await navigator.mediaDevices.getUserMedia({ audio: true })
    : await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
  media.getVideoTracks().forEach((t) => t.stop());
  if (!media.getAudioTracks().length) throw new Error("No audio was shared. Tick “Share audio” in the dialog.");
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 2048;
  an.smoothingTimeConstant = 0.6;
  ctx.createMediaStreamSource(media).connect(an);
  const bins = new Uint8Array(an.frequencyBinCount);
  const edges = Array.from({ length: 17 }, (_, i) => Math.round(2 * Math.pow(an.frequencyBinCount / 2, i / 16)));
  let busy = false;
  const id = window.setInterval(async () => {
    if (busy) return;
    an.getByteFrequencyData(bins);
    const bands = edges.slice(0, 16).map((lo, i) => {
      let m = 0;
      for (let b = lo; b < Math.max(lo + 1, edges[i + 1]); b++) m = Math.max(m, bins[b]);
      return m;
    });
    busy = true;
    try { await dev.sendAudio(bands); } catch { /* disconnected */ } finally { busy = false; }
  }, 33);
  const stop = () => { clearInterval(id); media.getTracks().forEach((t) => t.stop()); void ctx.close(); };
  media.getAudioTracks()[0].addEventListener("ended", stop);
  return stop;
}
