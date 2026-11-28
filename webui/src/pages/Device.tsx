import { useEffect, useState } from "react";
import type { Api } from "../App";
import { KEYS } from "../components/Keyboard";
import { Row, Segmented, Toggle } from "../components/controls";
import type { SocdPair } from "../hid";
import { keyIndex } from "../script/keynames";
import FilePicker from "../components/FilePicker";
import { useConfirmation } from "../components/Confirmation";
import { downloadProfile, makeProfile, PROFILE_LIMIT, readProfile, type Profile } from "../profiles";

const SOCD_MODES = [
  { value: 0, label: "Off" },
  { value: 1, label: "Last wins" },
  { value: 2, label: "Neutral" },
  { value: 3, label: "First wins" },
  { value: 4, label: "Deeper" },
];

const keyName = (i: number) => (KEYS[i] ? KEYS[i].label : "—");

export default function Device({ api }: { api: Api }) {
  const { st } = api;
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState("");
  const [name, setName] = useState("");
  const [savedName, setSavedName] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const { dev } = api;
  const { ask, confirmation } = useConfirmation();
  const [staged, setStaged] = useState<Profile | null>(null);
  const [backupMsg, setBackupMsg] = useState("");

  useEffect(() => {
    if (st.info.proto < 5) return;
    let active = true;
    dev.readUsbName().then((value) => {
      if (active) { setName(value); setSavedName(value); }
    }).catch((error) => { if (active) setMessage(String(error)); });
    return () => { active = false; };
  }, [dev, st.info.proto]);

  const run = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setMessage("");
    try { await fn(); } catch (error) { setMessage(String(error)); } finally { setBusy(""); setConfirm(""); }
  };

  // Snap tap uses SOCD slots 0 (axial W/S) and 1 (lateral A/D) in "last input wins" mode (1).
  const SNAP_MODE = 1;   // last input wins: the snap tap rule
  const snapOn = (slot: number, a: string, b: string) => {
    const p = st.socd[slot];
    return !!p && p.a === keyIndex(a) && p.b === keyIndex(b) && p.mode === SNAP_MODE;
  };
  const snapSet = (slot: number, a: string, b: string, on: boolean) => {
    const pairs = st.socd.map((q, i) => (i === slot ? (on ? { a: keyIndex(a) ?? 255, b: keyIndex(b) ?? 255, mode: SNAP_MODE } : { a: 255, b: 255, mode: 0 }) : q));
    api.setSocd(pairs);
  };

  const setPair = (p: number, patch: Partial<SocdPair>) =>
    api.setSocd(st.socd.map((q, i) => (i === p ? { ...q, ...patch } : q)));

  return (
    <div className="page device-grid">
      {confirmation}
      <section className="card">
        <h3>Input</h3>
        <Toggle label="N-key rollover" on={st.nkro} onChange={api.setNkro} />
        <Row label="Switch travel" value={`${api.travelMm.toFixed(1)} mm`}>
          <Segmented options={[3.4, 3.5, 3.8, 4.0].map((v) => ({ value: v, label: v.toFixed(1) }))} value={api.travelMm} onChange={api.setTravelMm} />
        </Row>
      </section>

      <section className="card">
        <h3>Snap tap</h3>
        <p className="hint">Opposite keys: the one pressed last wins, even before the other is released.</p>
        <Toggle label="Axial (W / S)" on={snapOn(0, "w", "s")} onChange={(on) => snapSet(0, "w", "s", on)} />
        <Toggle label="Lateral (A / D)" on={snapOn(1, "a", "d")} onChange={(on) => snapSet(1, "a", "d", on)} />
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
        <h3>Backup &amp; restore</h3>
        <p>Keymaps, actuation, lighting, SOCD and scripts in one file.</p>
        <div className="btnrow">
          <button className="btn primary" disabled={api.busy} onClick={() => downloadProfile(makeProfile(st, api.travelMm))}>Export settings</button>
        </div>
        <FilePicker title="Restore from a file" formats="JSON · up to 64 KB" accept=".json,application/json" disabled={api.busy}
          onFile={async (file) => {
            setStaged(null); setBackupMsg("");
            try {
              if (file.size > PROFILE_LIMIT) throw new Error("File exceeds 64 KB.");
              setStaged(readProfile(await file.text()));
            } catch (e) { setBackupMsg(String(e)); }
          }} />
        {staged && <div className="btnrow">
          <span className="hint">{staged.settings.scripts.length} scripts · {staged.travelMm} mm travel</span>
          <div className="spacer" />
          <button className="btn danger" disabled={api.busy} onClick={async () => {
            if (!await ask({ title: "Replace all settings?", action: "Restore", detail: "The keyboard's current settings and scripts are overwritten." })) return;
            try { await api.applyProfile(staged); setStaged(null); setBackupMsg("Restored and saved."); }
            catch (e) { setBackupMsg(String(e)); }
          }}>{api.busy ? "Restoring…" : "Restore"}</button>
        </div>}
        {backupMsg && <p role="status" className="hint">{backupMsg}</p>}
      </section>

      <section className="card">
        <h3>Firmware</h3>
        <dl className="facts">
          <dt>Version</dt><dd>{st.info.fw}</dd>
          <dt>Protocol</dt><dd>{st.info.proto}</dd>
        </dl>
        <div className="btnrow"><a className="btn" href="/firmware">Update or restore firmware</a></div>
        <div className="btnrow">
          {confirm === "defaults" ? (
            <button className="btn danger" disabled={!!busy} onClick={() => run("defaults", async () => { await api.dev.defaults(); await api.dev.save(); await api.reload(); if (st.info.proto >= 5) { setName(""); setSavedName(""); } })}>Confirm reset</button>
          ) : (
            <button className="btn" disabled={!!busy} onClick={() => setConfirm("defaults")}>Reset to defaults</button>
          )}
        </div>
      </section>

      <section className="card">
        <h3>USB device name</h3>
        {st.info.proto < 5 ? <p className="hint">Install firmware 0.6.0 or later to change the name.</p> : (
          <>
            <label className="flash-file">Product name
              <input value={name} maxLength={30} placeholder="WIN68 HE (open firmware)"
                disabled={!!busy || savedName === null} onChange={(event) => setName(event.target.value)} />
            </label>
            <p className="hint">Use up to 30 ASCII characters. Leave it empty to restore the default name.</p>
            <button className="btn primary" disabled={!!busy || savedName === null || name === savedName}
              onClick={() => run("name", async () => {
                await dev.writeUsbName(name);
                setSavedName(name);
                setMessage("USB name saved. Unplug and reconnect the keyboard to apply it.");
              })}>Save USB name</button>
          </>
        )}
        {message && <p role="status">{message}</p>}
      </section>
    </div>
  );
}
