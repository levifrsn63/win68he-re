import { useState } from "react";
import type { Api } from "../App";
import { KEYS } from "../components/Keyboard";
import { Row, Segmented, Toggle } from "../components/controls";
import type { SocdPair } from "../hid";

const SOCD_MODES = [
  { value: 0, label: "Off" },
  { value: 1, label: "Last wins" },
  { value: 2, label: "Neutral" },
  { value: 3, label: "First wins" },
];

const keyName = (i: number) => (KEYS[i] ? KEYS[i].label : "—");

export default function Device({ api }: { api: Api }) {
  const { st } = api;
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState("");

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    try { await fn(); } finally { setBusy(""); setConfirm(""); }
  };

  const setPair = (p: number, patch: Partial<SocdPair>) =>
    api.setSocd(st.socd.map((q, i) => (i === p ? { ...q, ...patch } : q)));

  return (
    <div className="page narrow">
      <section className="card">
        <h3>Input</h3>
        <Toggle label="N-key rollover" on={st.nkro} onChange={api.setNkro} />
        <Row label="Switch travel" value={`${api.travelMm.toFixed(1)} mm`}>
          <Segmented options={[3.4, 3.5, 3.8, 4.0].map((v) => ({ value: v, label: v.toFixed(1) }))} value={api.travelMm} onChange={api.setTravelMm} />
        </Row>
      </section>

      <section className="card">
        <h3>SOCD</h3>
        <div className="socd">
          {st.socd.map((p, i) => (
            <div key={i} className="socd-row">
              <select value={p.a} onChange={(e) => setPair(i, { a: Number(e.target.value) })}>
                <option value={255}>—</option>
                {KEYS.map((k) => <option key={k.i} value={k.i}>{k.label}</option>)}
              </select>
              <span className="muted">+</span>
              <select value={p.b} onChange={(e) => setPair(i, { b: Number(e.target.value) })}>
                <option value={255}>—</option>
                {KEYS.map((k) => <option key={k.i} value={k.i}>{k.label}</option>)}
              </select>
              <Segmented options={SOCD_MODES} value={p.mode} onChange={(mode) => setPair(i, { mode })} />
            </div>
          ))}
        </div>
        <p className="hint">{st.socd.filter((p) => p.mode && p.a < 68 && p.b < 68).map((p) => `${keyName(p.a)}/${keyName(p.b)}`).join("  ") || "No pairs"}</p>
      </section>

      <section className="card">
        <h3>Calibration</h3>
        <div className="btnrow">
          <button className="btn" disabled={!!busy} onClick={() => run("rest", () => api.dev.recalibrate())}>
            {busy === "rest" ? "…" : "Re-zero keys"}
          </button>
          <button className="btn" disabled={!!busy} onClick={() => run("bottom", async () => { await api.dev.clearBottom(); await api.dev.save(); })}>
            {busy === "bottom" ? "…" : "Forget bottom-out"}
          </button>
        </div>
        <p className="hint">Re-zero with no keys pressed. Bottom-out is learned as you type.</p>
      </section>

      <section className="card">
        <h3>Firmware</h3>
        <dl className="facts">
          <dt>Version</dt><dd>{st.info.fw}</dd>
          <dt>Protocol</dt><dd>{st.info.proto}</dd>
        </dl>
        <div className="btnrow">
          {confirm === "defaults" ? (
            <button className="btn danger" onClick={() => run("defaults", async () => { await api.dev.defaults(); await api.dev.save(); await api.reload(); })}>Confirm reset</button>
          ) : (
            <button className="btn" onClick={() => setConfirm("defaults")}>Reset to defaults</button>
          )}
          {confirm === "boot" ? (
            <button className="btn danger" onClick={() => run("boot", () => api.dev.rebootToBootloader())}>Confirm update mode</button>
          ) : (
            <button className="btn" onClick={() => setConfirm("boot")}>Update mode</button>
          )}
        </div>
        <p className="hint">Export scripts before updating. The USB update erases scripts and settings. Prepare a checked firmware image with <code>python tools/iap.py update IMAGE</code> before entering update mode.</p>
      </section>
    </div>
  );
}
