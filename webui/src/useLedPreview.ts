import { useEffect, useRef, useState } from "react";
import type { DeviceState, LightCfg } from "./hid";
import { KEYS } from "./components/Keyboard";
import { getLive, subscribeLive } from "./live";

// Mirrors firmware/src/lighting.c closely enough to preview each effect.
function hsv(h: number): [number, number, number] {
  const seg = Math.floor(h / 256) % 6, f = h % 256, up = f, dn = 255 - f;
  return ([[255, up, 0], [dn, 255, 0], [0, 255, up], [0, dn, 255], [up, 0, 255], [255, 0, dn]] as [number, number, number][])[seg];
}

const sameFrame = (a: (string | undefined)[], b: (string | undefined)[]) =>
  a.length === b.length && a.every((value, i) => value === b[i]);

export function useLedPreview(l: LightCfg, colors: DeviceState["colors"]): (string | undefined)[] {
  const [frame, setFrame] = useState<(string | undefined)[]>([]);
  const heat = useRef(new Float32Array(KEYS.length));
  const wake = useRef<() => void>(() => {});

  useEffect(() => subscribeLive(() => {
    const down = getLive()?.down;
    if (!down?.some(Boolean)) return;
    down.forEach((d, i) => { if (d) heat.current[i] = 1; });
    wake.current();
  }), []);

  useEffect(() => {
    let timer: number | undefined;
    const animated = l.mode === 2 || l.mode === 3 || l.mode === 4;
    const reactive = l.mode !== 0 && (l.mode === 5 || l.mode === 6 || l.overlay);
    const t0 = performance.now();
    const loop = () => {
      const phase = ((performance.now() - t0) / 10) * l.speed * 3;
      const h = heat.current;
      timer = undefined;
      const next = KEYS.map((k) => {
        const x4 = Math.round((k.x + k.w / 2) * 4);
        let c: number[] | null = null;
        switch (l.mode) {
          case 1: c = l.c1; break;
          case 2: c = hsv(Math.floor(x4 * 24 + k.y * 32 + phase) % 1536); break;
          case 3: c = hsv(Math.floor(phase) % 1536); break;
          case 4: { const p = phase % 512, v = (p < 256 ? p : 511 - p) / 255; c = l.c1.map((x) => x * v * v); break; }
          case 5: case 6: c = l.c1.map((x) => x * 0.1); break;
          case 7: c = colors[k.i]; break;
        }
        if (reactive && h[k.i] > 0)
          c = (c ?? [0, 0, 0]).map((x, j) => Math.min(255, x + l.c2[j] * h[k.i]));
        return c && l.brightness ? `rgb(${c.map(x => Math.round(x * l.brightness / 255)).join(",")})` : undefined;
      });
      setFrame((previous) => sameFrame(previous, next) ? previous : next);
      for (let i = 0; i < h.length; i++) h[i] = Math.max(0, h[i] - (4 + l.speed * 2) * 2 / 255);
      if (animated || (reactive && h.some((value) => value > 0))) schedule();
    };
    const schedule = () => { if (timer === undefined) timer = window.setTimeout(loop, 40); };
    wake.current = reactive ? schedule : () => {};
    loop();
    return () => { window.clearTimeout(timer); wake.current = () => {}; };
  }, [l.mode, l.speed, l.brightness, l.overlay, l.c1, l.c2, colors]);

  return frame;
}
