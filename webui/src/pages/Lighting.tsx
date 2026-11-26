import { useState } from "react";
import type { Api } from "../App";
import Keyboard from "../components/Keyboard3D";
import { LIGHTING_PRESETS, matchesPreset } from "../lightingPresets";
import { useLedPreview } from "../useLedPreview";
import { ColorInput, Row, Segmented, Slider, Toggle, rgbCss } from "../components/controls";

export const MODES = ["Off", "Solid", "Wave", "Cycle", "Breathe", "Reactive", "Ripple", "Custom"];
const CUSTOM = 7;
const USES_C1 = new Set([1, 4, 5, 6]);
const USES_C2 = new Set([5, 6]);
const ANIMATED = new Set([2, 3, 4, 5, 6]);

export default function Lighting({ api }: { api: Api }) {
  const { st } = api;
  const l = st.light;
  const [brush, setBrush] = useState<[number, number, number]>([255, 255, 255]);
  const [sel, setSel] = useState<Set<number>>(new Set());

  const preview = useLedPreview(api);

  const paint = (s: Set<number>) => {
    const added = [...s].filter((i) => !sel.has(i));
    setSel(s);
    if (added.length) api.setColors(added, brush);
  };

  return (
    <div className="page">
      <Keyboard
        selected={l.mode === CUSTOM ? sel : undefined}
        onSelect={l.mode === CUSTOM ? paint : undefined}
        color={(i) => preview[i]}
      />
      <section className="card lighting-presets" aria-labelledby="lighting-presets">
        <h2 id="lighting-presets">Lighting presets</h2>
        <div className="lighting-preset-grid">
          {LIGHTING_PRESETS.map((preset) => <button className="lighting-preset"
            key={preset.name} aria-label={preset.name} aria-pressed={matchesPreset(preset, st)} onClick={() => {
              setSel(new Set());
              api.applyLightingPreset(preset.light, preset.colors);
            }}>
            <span className="lighting-swatches" aria-hidden="true">
              {preset.swatches.map((color, i) => <span key={i} style={{ background: rgbCss(color) }} />)}
            </span>
            <strong>{preset.name}</strong>
            <span>{preset.effect}</span>
          </button>)}
        </div>
      </section>
      <div className="selbar">
        <Segmented options={MODES.map((m, i) => ({ value: i, label: m }))} value={l.mode} onChange={(mode) => { setSel(new Set()); api.setLight({ mode }); }} />
      </div>

      <div className="panel two">
        <section>
          <Row label="Brightness" value={`${Math.round((l.brightness / 255) * 100)}%`}>
            <Slider min={0} max={255} value={l.brightness} onChange={(brightness) => api.setLight({ brightness })} />
          </Row>
          {ANIMATED.has(l.mode) && (
            <Row label="Speed" value={l.speed}>
              <Slider min={1} max={10} value={l.speed} onChange={(speed) => api.setLight({ speed })} />
            </Row>
          )}
          <Row label="Sleep">
            <Segmented
              options={[0, 1, 5, 10, 30].map((m) => ({ value: m, label: m ? `${m} min` : "Never" }))}
              value={l.sleepMin}
              onChange={(sleepMin) => api.setLight({ sleepMin })}
            />
          </Row>
        </section>

        <section>
          {USES_C1.has(l.mode) && (
            <Row label={USES_C2.has(l.mode) ? "Base" : "Colour"}><ColorInput value={l.c1} onChange={(c1) => api.setLight({ c1 })} /></Row>
          )}
          {(USES_C2.has(l.mode) || l.overlay) && (
            <Row label="Highlight"><ColorInput value={l.c2} onChange={(c2) => api.setLight({ c2 })} /></Row>
          )}
          {l.mode !== 5 && l.mode !== 0 && (
            <Toggle label="Flash on keypress" on={l.overlay} onChange={(overlay) => api.setLight({ overlay })} />
          )}
          {l.mode === CUSTOM && (
            <>
              <Row label="Brush"><ColorInput value={brush} onChange={(c) => { setBrush(c); setSel(new Set()); }} /></Row>
              <div className="btnrow">
                <button className="btn" onClick={() => api.setColors(st.colors.map((_, i) => i), brush)}>Fill all</button>
                <button className="btn" onClick={() => setSel(new Set())}>New stroke</button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
