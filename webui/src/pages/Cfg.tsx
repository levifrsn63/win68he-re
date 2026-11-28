import { useRef, useState, type ReactNode } from "react";
import type { Api } from "../App";
import { KEYS } from "../components/Keyboard";
import { Row, Segmented, Slider, Toggle } from "../components/controls";
import { CFG_DEFAULTS, CFG_SCRIPT_NAMES, cfgFromText, cfgScripts, cfgToText, keyNameOf, type CfgSettings } from "../cfg";
import { buildBlob, ScriptError } from "../script/compiler";
import { KC_SCRIPT, SCRIPT_MAX, SCRIPT_PROTO_V4 } from "../script/opcodes";
import { keyIndex } from "../script/keynames";

const STORE = "cfg";

function load(): CfgSettings {
  try {
    const raw = localStorage.getItem(STORE);
    return raw ? { ...CFG_DEFAULTS, ...JSON.parse(raw) } : CFG_DEFAULTS;
  } catch { return CFG_DEFAULTS; }
}

/** Every setting of StrafeHelper's config tab, in the same order. Apply writes the enabled features to the keyboard. */
export default function Cfg({ api }: { api: Api }) {
  const { st } = api;
  const [c, setC] = useState<CfgSettings>(load);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const supported = st.info.proto >= SCRIPT_PROTO_V4;

  const set = (next: CfgSettings) => {
    setC(next);
    localStorage.setItem(STORE, JSON.stringify(next));
  };
  const keys = KEYS;
  const keyOptions = keys.map((k) => ({ value: k.i, label: k.label }));
  const indexOf = (name: string) => keyIndex(name) ?? 0;
  const setKey = (field: "trigger" | "key" | "bind", owner: "lurch" | "turboLoot" | "turboJump" | "superglide", i: number) => {
    const name = keyNameOf(i, keys);
    if (owner === "lurch") set({ ...c, lurch: { ...c.lurch, [field]: name } });
    else if (owner === "turboLoot") set({ ...c, turboLoot: { ...c.turboLoot, [field]: name } });
    else if (owner === "turboJump") set({ ...c, turboJump: { ...c.turboJump, [field]: name } });
    else set({ ...c, superglide: { ...c.superglide, [field]: name } });
  };

  // StrafeHelper's conflict warning: the same key used by two enabled features
  const binds = [
    { name: "Lurch Trigger", key: c.lurch.enabled ? c.lurch.trigger : null },
    { name: "Turbo Loot", key: c.turboLoot.enabled ? c.turboLoot.key : null },
    { name: "Turbo Jump", key: c.turboJump.enabled ? c.turboJump.key : null },
    { name: "Superglide", key: c.superglide.enabled ? c.superglide.bind : null },
  ];
  const conflictOf = (self: string, key: string | null) => {
    if (!key) return null;
    const other = binds.find((b) => b.name !== self && b.key === key);
    return other ? other.name : null;
  };

  const apply = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (!supported) throw new Error("Macros need firmware 0.9.0 or later. Update it on the Firmware page.");
      const drafts = [...st.scripts];
      const slots: { slot: number; key: number }[] = [];
      for (const item of cfgScripts(c)) {
        let i = drafts.findIndex((s) => s.name === item.name);
        if (i < 0) {
          if (drafts.length >= SCRIPT_MAX) throw new Error(`The keyboard holds ${SCRIPT_MAX} scripts. Remove one on the Scripts page first.`);
          drafts.push({ name: item.name, src: item.src });
          i = drafts.length - 1;
        } else drafts[i] = { name: item.name, src: item.src };
        const k = item.bind ? keyIndex(item.bind) : undefined;
        if (k !== undefined) slots.push({ slot: i, key: k });
      }
      const blob = buildBlob(drafts, { travelMm: api.travelMm });
      await api.dev.uploadScripts(blob);
      api.rememberScripts(drafts);
      for (const s of slots) api.setKeymap(0, s.key, KC_SCRIPT | s.slot);
      setMessage("Applied to the keyboard.");
    } catch (e) {
      setMessage(e instanceof ScriptError ? e.message : String((e as Error).message ?? e));
    } finally { setBusy(false); }
  };

  const exportCfg = () => {
    const url = URL.createObjectURL(new Blob([cfgToText(c)], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = "config.cfg"; a.click();
    URL.revokeObjectURL(url);
  };

  const importCfg = async (f: File) => {
    try { set(cfgFromText(await f.text(), c)); setMessage("Loaded config.cfg. Apply to put it on the keyboard."); }
    catch { setMessage("That file is not a config.cfg."); }
  };

  const keyRow = (label: string, owner: "lurch" | "turboLoot" | "turboJump" | "superglide", field: "trigger" | "key" | "bind", name: string, self: string) => {
    const conflict = conflictOf(self, name);
    return (
      <div className="cfg-key">
        <span className="cfg-label">{label}</span>
        <select aria-label={label} value={indexOf(name)} onChange={(e) => setKey(field, owner, Number(e.target.value))}>
          {keyOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {conflict && <span className="err-inline">Conflict: “{name}” is also used by {conflict}</span>}
      </div>
    );
  };

  const modeRow = (value: boolean, onChange: (hold: boolean) => void, label: string) => (
    <Row label={`${label} · Bind mode`}>
      <Segmented options={[{ value: "hold", label: "Hold" }, { value: "toggle", label: "Toggle" }]}
        value={value ? "hold" : "toggle"} onChange={(v) => onChange(v === "hold")} />
    </Row>
  );

  const ms = (label: string, value: number, lo: number, hi: number, onChange: (v: number) => void): ReactNode => (
    <Row label={label} value={`${value}ms`}>
      <Slider min={lo} max={hi} value={value} onChange={onChange} />
    </Row>
  );

  return (
    <div className="page cfg-page">
      <div className="cfg-head">
        <div>
          <h3>cfg</h3>
          <p className="hint">StrafeHelper's settings. Apply puts the enabled features on the keyboard.</p>
        </div>
        <div className="btnrow">
          <button className="btn primary" disabled={busy || !supported} onClick={apply}>{busy ? "Applying…" : "Apply to keyboard"}</button>
          <button className="btn" onClick={exportCfg}>Export config.cfg</button>
          <button className="btn" onClick={() => file.current?.click()}>Import</button>
          <input ref={file} type="file" accept=".cfg,text/plain" hidden onChange={(e) => {
            const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void importCfg(f);
          }} />
        </div>
      </div>

      <section className="card cfg-group">
        <h4 className="cfg-title">Features</h4>
        <Toggle label="Lurch Strafing" on={c.lurch.enabled} onChange={(on) => set({ ...c, lurch: { ...c.lurch, enabled: on } })} />
        <p className="hint">Spams movement keys to change air-strafe directions.</p>
        {c.lurch.enabled && (
          <div className="cfg-children">
            {keyRow("Trigger Key", "lurch", "trigger", c.lurch.trigger, "Lurch Trigger")}
            {modeRow(c.lurch.hold, (hold) => set({ ...c, lurch: { ...c.lurch, hold } }), "Lurch Strafe")}
            {ms("Spam Delay", c.lurch.delay, 1, 100, (delay) => set({ ...c, lurch: { ...c.lurch, delay } }))}
            {ms("Hold Duration", c.lurch.hold_ms, 0, 50, (hold_ms) => set({ ...c, lurch: { ...c.lurch, hold_ms } }))}
          </div>
        )}
        <Toggle label="SnapTap (SOCD)" on={c.snapTap} onChange={(snapTap) => set({ ...c, snapTap })} />
        <p className="hint">Prevents simultaneous movement key conflicts (A+D / W+S).</p>
      </section>

      <section className="card cfg-group">
        <h4 className="cfg-title">Turbo Functions</h4>
        <Toggle label="Turbo Loot" on={c.turboLoot.enabled} onChange={(on) => set({ ...c, turboLoot: { ...c.turboLoot, enabled: on } })} />
        <p className="hint">Spams your loot key, useful for fast-looting.</p>
        {c.turboLoot.enabled && (
          <div className="cfg-children">
            {keyRow("Loot Key", "turboLoot", "key", c.turboLoot.key, "Turbo Loot")}
            {modeRow(c.turboLoot.hold, (hold) => set({ ...c, turboLoot: { ...c.turboLoot, hold } }), "Turbo Loot")}
            {ms("Loot Spam Delay", c.turboLoot.delay, 1, 100, (delay) => set({ ...c, turboLoot: { ...c.turboLoot, delay } }))}
            {ms("Loot Hold Duration", c.turboLoot.hold_ms, 0, 50, (hold_ms) => set({ ...c, turboLoot: { ...c.turboLoot, hold_ms } }))}
          </div>
        )}
        <Toggle label="Turbo Jump" on={c.turboJump.enabled} onChange={(on) => set({ ...c, turboJump: { ...c.turboJump, enabled: on } })} />
        <p className="hint">Spams the jump key, useful for bunnyhopping.</p>
        {c.turboJump.enabled && (
          <div className="cfg-children">
            {keyRow("Jump Key", "turboJump", "key", c.turboJump.key, "Turbo Jump")}
            {modeRow(c.turboJump.hold, (hold) => set({ ...c, turboJump: { ...c.turboJump, hold } }), "Turbo Jump")}
            {ms("Jump Spam Delay", c.turboJump.delay, 1, 100, (delay) => set({ ...c, turboJump: { ...c.turboJump, delay } }))}
            {ms("Jump Hold Duration", c.turboJump.hold_ms, 0, 50, (hold_ms) => set({ ...c, turboJump: { ...c.turboJump, hold_ms } }))}
          </div>
        )}
      </section>

      <section className="card cfg-group">
        <h4 className="cfg-title">Superglide</h4>
        <Toggle label="Superglide" on={c.superglide.enabled} onChange={(on) => set({ ...c, superglide: { ...c.superglide, enabled: on } })} />
        <p className="hint">Automates the frame-perfect Jump → Crouch sequence.</p>
        {c.superglide.enabled && (
          <div className="cfg-children">
            {keyRow("Superglide Bind", "superglide", "bind", c.superglide.bind, "Superglide")}
            <Row label="Target FPS" value={`${c.superglide.fps}`}>
              <Slider min={30} max={300} value={c.superglide.fps} onChange={(fps) => set({ ...c, superglide: { ...c.superglide, fps } })} />
            </Row>
          </div>
        )}
      </section>

      <section className="card cfg-group">
        <h4 className="cfg-title">Input Backend</h4>
        <p className="hint">
          <span className="ok-inline">[ OK ]</span> The keyboard's firmware sends the input, so no driver is needed. Interception is a PC-only option and is not used here.
        </p>
      </section>

      <section className="card cfg-group">
        <h4 className="cfg-title">Delay Jitter</h4>
        <Toggle label="Enable Jitter" on={c.jitter.enabled} onChange={(on) => set({ ...c, jitter: { ...c.jitter, enabled: on } })} />
        {c.jitter.enabled && (
          <div className="cfg-children">
            <Row label="Jitter Range" value={`+/-${c.jitter.ms}ms`}>
              <Slider min={1} max={20} value={c.jitter.ms} onChange={(ms) => set({ ...c, jitter: { ...c.jitter, ms } })} />
            </Row>
            <p className="hint">Randomizes spam and turbo delays by +/- this amount.</p>
          </div>
        )}
      </section>

      {message && <p role="status" className="hint">{message}</p>}
      <p className="hint">Installed scripts: {CFG_SCRIPT_NAMES.filter((n) => st.scripts.some((s) => s.name === n)).length} of {CFG_SCRIPT_NAMES.length}</p>
    </div>
  );
}
