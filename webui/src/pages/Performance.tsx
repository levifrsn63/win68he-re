import { useState } from "react";
import type { Api } from "../App";
import type { KeyCfg } from "../hid";
import { useBoard } from "../board";
import { useLive } from "../live";
import { Row, Slider, Toggle, Segmented } from "../components/controls";

const PRESETS: { label: string; cfg: Partial<KeyCfg>; mm: { act: number; rt?: number } }[] = [
  { label: "Typing", cfg: {}, mm: { act: 2.0 } },
  { label: "Gaming", cfg: {}, mm: { act: 1.0, rt: 0.15 } },
  { label: "Competitive", cfg: {}, mm: { act: 0.3, rt: 0.05 } },
];

export default function Performance({ api }: { api: Api }) {
  const { st, travelMm } = api;
  const [sel, setSel] = useState<Set<number>>(new Set());
  const all = st.keys.map((_, i) => i);
  const idx = sel.size ? [...sel] : all;
  const first = st.keys[idx[0]];

  const toU = (mm: number) => Math.max(1, Math.min(255, Math.round((mm / travelMm) * 255)));
  const toMm = (u: number) => (u / 255) * travelMm;
  const fmt = (u: number) => toMm(u).toFixed(2);
  const set = (patch: Partial<KeyCfg>) => api.setKeys(idx, patch);

  const setActuation = (mm: number) => {
    const a = toU(mm);
    set({ actuation: a, release: Math.max(0, a - toU(0.1)) });
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    const a = toU(p.mm.act);
    const rt = p.mm.rt ? toU(p.mm.rt) : 0;
    set({ actuation: a, release: Math.max(0, a - toU(0.1)), rtPress: rt, rtRelease: rt, continuous: !!p.mm.rt });
  };

  useBoard({
    selected: sel,
    onSelect: setSel,
    sub: (i) => (st.keys[i].rtPress ? `${fmt(st.keys[i].actuation)} RT` : fmt(st.keys[i].actuation)),
  });

  return (
    <div className="page">
      <div className="selbar">
        <span className="scope">{sel.size ? `${sel.size} key${sel.size > 1 ? "s" : ""}` : "All keys"}</span>
        <span className="muted">{sel.size ? "" : "Click or drag keys to edit only those"}</span>
        <div className="spacer" />
        {sel.size > 0 && <button className="link" onClick={() => setSel(new Set())}>Clear</button>}
      </div>

      <div className="cols">
        <section className="panel">
          <h3>Actuation</h3>
          <Row label="Point" value={`${fmt(first.actuation)} mm`}>
            <Slider min={0.1} max={travelMm - 0.1} step={0.05} value={Number(toMm(first.actuation).toFixed(2))} onChange={setActuation} />
          </Row>
          {!first.rtPress && (
            <Row label="Release" value={`${fmt(first.release)} mm`}>
              <Slider min={0} max={toMm(first.actuation)} step={0.05} value={Number(toMm(first.release).toFixed(2))}
                onChange={(mm) => set({ release: Math.min(first.actuation - 1, toU(mm)) })} />
            </Row>
          )}
          <Segmented options={PRESETS.map((p) => ({ value: p.label, label: p.label }))} value="" onChange={(v) => applyPreset(PRESETS.find((p) => p.label === v)!)} />
        </section>

        <section className="panel">
          <h3>Rapid trigger</h3>
          <Toggle label="Enabled" on={!!first.rtPress} onChange={(on) => set(on ? { rtPress: toU(0.15), rtRelease: toU(0.15) } : { rtPress: 0, rtRelease: 0 })} />
          <div className={first.rtPress ? "reveal open" : "reveal"}>
            <div>
              <Row label="Press" value={`${fmt(first.rtPress)} mm`}>
                <Slider min={0.02} max={1} step={0.01} value={Number(toMm(first.rtPress || 1).toFixed(2))} onChange={(mm) => set({ rtPress: toU(mm) })} />
              </Row>
              <Row label="Release" value={`${fmt(first.rtRelease)} mm`}>
                <Slider min={0.02} max={1} step={0.01} value={Number(toMm(first.rtRelease || 1).toFixed(2))} onChange={(mm) => set({ rtRelease: toU(mm) })} />
              </Row>
              <Toggle label="Continuous" on={first.continuous} onChange={(v) => set({ continuous: v })} />
            </div>
          </div>
        </section>

        <section className="panel">
          <h3>Dead zones</h3>
          <Row label="Top" value={`${fmt(first.dzTop)} mm`}>
            <Slider min={0} max={0.6} step={0.02} value={Number(toMm(first.dzTop).toFixed(2))} onChange={(mm) => set({ dzTop: Math.round((mm / travelMm) * 255) })} />
          </Row>
          <Row label="Bottom" value={`${fmt(first.dzBottom)} mm`}>
            <Slider min={0} max={0.6} step={0.02} value={Number(toMm(first.dzBottom).toFixed(2))} onChange={(mm) => set({ dzBottom: Math.round((mm / travelMm) * 255) })} />
          </Row>
          {idx.length === 1 && <Meter i={idx[0]} cfg={first} toMm={toMm} />}
        </section>
      </div>
    </div>
  );
}

function Meter({ i, cfg, toMm }: { i: number; cfg: KeyCfg; toMm: (u: number) => number }) {
  const live = useLive();
  const travel = live?.travel[i] ?? 0, down = !!live?.down[i];
  const p = (u: number) => `${(u / 255) * 100}%`;
  return (
    <div className="meter">
      <div className="meter-track">
        <div className={down ? "meter-fill on" : "meter-fill"} style={{ width: p(travel) }} />
        <div className="meter-mark" style={{ left: p(cfg.actuation) }} />
        {!cfg.rtPress && <div className="meter-mark rel" style={{ left: p(cfg.release) }} />}
      </div>
      <div className="meter-legend"><span>{toMm(travel).toFixed(2)} mm</span><span>{down ? "down" : "up"}</span></div>
    </div>
  );
}
