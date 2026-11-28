import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Api } from "../App";
import type { ScriptSource } from "../script/compiler";
import { KEYS } from "../components/Keyboard";
import { Row, Segmented, Slider, Toggle } from "../components/controls";
import { CFG_DEFAULTS, CFG_SCRIPT_NAMES, cfgFromText, cfgScripts, cfgToText, type CfgSettings } from "../cfg";
import { buildBlob, ScriptError } from "../script/compiler";
import { KC_SCRIPT, SCRIPT_MAX, SCRIPT_PROTO_V4 } from "../script/opcodes";
import { keyIndex } from "../script/keynames";
import { useLive } from "../live";

const STORE = "cfg";

/** Browser key code -> the name the scripts use. Same mapping as the Scripts preview. */
const ALIASES: Record<string, string> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Escape: "esc", ControlLeft: "ctrl", ControlRight: "rctrl", ShiftLeft: "shift",
  ShiftRight: "rshift", AltLeft: "alt", AltRight: "ralt", MetaLeft: "win", MetaRight: "rwin",
  BracketLeft: "lbracket", BracketRight: "rbracket", Space: "space", Backquote: "grave",
  Enter: "enter", Backspace: "bksp", Tab: "tab", CapsLock: "caps",
};

/** The modifiers by their `key` value, for browsers that send no usable `code`. */
const MODIFIERS: Record<string, [string, string]> = {
  Control: ["ctrl", "rctrl"], Shift: ["shift", "rshift"], Alt: ["alt", "ralt"], AltGraph: ["ralt", "ralt"], Meta: ["win", "rwin"],
};

/** Keys that do a job of their own. A feature bound to one of them takes that job away. */
const TYPING_KEYS = new Set(["ctrl", "rctrl", "shift", "rshift", "alt", "ralt", "win", "rwin", "space", "enter", "esc", "tab", "bksp", "caps"]);

function nameFromEvent(e: KeyboardEvent): string | null {
  const modifier = MODIFIERS[e.key];
  if (modifier) {
    const right = e.code.startsWith("Right") || e.location === 2;
    const name = right ? modifier[1] : modifier[0];
    return keyIndex(name) !== undefined ? name : null;
  }
  const letter = /^Key([A-Z])$/.exec(e.code);
  const digit = /^Digit([0-9])$/.exec(e.code);
  const name = letter ? letter[1].toLowerCase() : digit ? digit[1] : ALIASES[e.code] ?? e.code.toLowerCase();
  return keyIndex(name) !== undefined ? name : null;
}

/** StrafeHelper's rebind button: click, press the key you want, Escape cancels. */
function KeyListener({ name, onPick }: { name: string; onPick: (name: string) => void }) {
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!listening) return;
    const down = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") { setListening(false); setNote(""); return; }
      const picked = nameFromEvent(e);
      if (picked) { onPick(picked); setListening(false); setNote(""); }
      else setNote("That key is not on this keyboard.");
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, [listening, onPick]);
  const label = KEYS[keyIndex(name) ?? -1]?.label ?? name.toUpperCase();
  return (
    <span className="cfg-listener">
      <button type="button" className={listening ? "chip on" : "chip"} onClick={() => { setNote(""); setListening(!listening); }}>
        {listening ? "Press a key…" : label}
      </button>
      {note && <span className="hint">{note}</span>}
    </span>
  );
}

function load(): CfgSettings {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return CFG_DEFAULTS;
    const saved = JSON.parse(raw);
    // merge each feature, so settings saved before a new option existed keep its default
    const merged: CfgSettings = { ...CFG_DEFAULTS };
    for (const k of Object.keys(CFG_DEFAULTS) as (keyof CfgSettings)[]) {
      merged[k] = typeof CFG_DEFAULTS[k] === "object" ? { ...CFG_DEFAULTS[k], ...saved[k] } as never : (saved[k] ?? CFG_DEFAULTS[k]);
    }
    return merged;
  } catch { return CFG_DEFAULTS; }
}

/** Every setting of StrafeHelper's config tab, in the same order. Apply writes the enabled features to the keyboard. */
export default function Cfg({ api }: { api: Api }) {
  const { st } = api;
  const [c, setC] = useState<CfgSettings>(load);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const supported = st.info.proto >= SCRIPT_PROTO_V4;

  // Every change is saved at once and synced to the keyboard after a short pause.
  // Slider drags wait until the slider is let go (onCommit flushes the sync).
  const cRef = useRef(c);
  cRef.current = c;
  const syncTimer = useRef<number | undefined>(undefined);
  const syncing = useRef(false);
  const again = useRef(false);
  const set = (next: CfgSettings) => {
    setC(next);
    cRef.current = next;
    localStorage.setItem(STORE, JSON.stringify(next));
    window.clearTimeout(syncTimer.current);
    syncTimer.current = window.setTimeout(() => void syncNow(), 700);
  };
  const flushSync = () => {
    window.clearTimeout(syncTimer.current);
    void syncNow();
  };
  const syncNow = async () => {
    if (syncing.current) { again.current = true; return; }
    syncing.current = true;
    try { await applyCfg(cRef.current); }
    finally {
      syncing.current = false;
      if (again.current) { again.current = false; void syncNow(); }
    }
  };
  const setKeyName = (field: "trigger" | "key" | "bind", owner: "lurch" | "turboLoot" | "turboJump" | "superglide", name: string) => {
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

  const [steps, setSteps] = useState<{ ok: boolean; text: string }[]>([]);
  const live = useLive();
  const pressed = KEYS.filter((k, i) => live?.down[i]).map((k) => k.label);

  /**
   * Writes the enabled features and reads everything back. Scripts keep their keys even when the list changes:
   * keys follow their scripts to new slots, and keys of removed cfg scripts get their normal key back.
   */
  const applyCfg = async (cfg: CfgSettings) => {
    const log: { ok: boolean; text: string }[] = [];
    const say = (ok: boolean, text: string) => { log.push({ ok, text }); setSteps([...log]); };
    setBusy(true);
    setSteps([]);
    try {
      if (!supported) throw new Error("Macros need firmware 0.9.0 or later. Update it on the Firmware page.");
      const items = cfgScripts(cfg);
      say(true, cfg.master ? `${items.length} feature${items.length === 1 ? "" : "s"} enabled` : "All cfg features are off");

      // scripts that are not cfg's stay in their order; remember where each one moves
      const oldToNew = new Map<number, number>();
      const drafts: ScriptSource[] = [];
      st.scripts.forEach((sc, old) => {
        if (CFG_SCRIPT_NAMES.includes(sc.name)) return;
        oldToNew.set(old, drafts.length);
        drafts.push({ name: sc.name, src: sc.src });
      });
      // enabled cfg scripts go at the end
      const bindings: { name: string; key: number; bind: string; slot: number }[] = [];
      for (const item of items) {
        if (drafts.length >= SCRIPT_MAX) throw new Error(`The keyboard holds ${SCRIPT_MAX} scripts. Remove one on the Scripts page first.`);
        const slot = drafts.length;
        drafts.push({ name: item.name, src: item.src });
        if (item.bind) {
          const k = keyIndex(item.bind);
          if (k === undefined) throw new Error(`“${item.bind}” is not a key on this keyboard.`);
          bindings.push({ name: item.name, key: k, bind: item.bind, slot });
        } else say(true, `${item.name.replace("CFG · ", "")} watches its key (not bound)`);
      }
      const blob = buildBlob(drafts, { travelMm: api.travelMm });
      say(true, `Compiled ${drafts.length} scripts (${blob.length} bytes)`);

      const map = await api.dev.readKeymap();
      await api.dev.uploadScripts(blob);
      const back = await api.dev.readScripts();
      const same = drafts.length === back.length && drafts.every((d, i) => back[i]?.name === d.name && back[i]?.src === d.src);
      say(same, same ? "Keyboard stored the scripts, read back identical" : "Keyboard copy differs from what was sent");
      if (!same) throw new Error("The keyboard did not keep the scripts. Try Apply again.");
      api.rememberScripts(drafts);

      // every key that pointed at a script: follow it to its new slot, or give back its normal key
      for (let k = 0; k < KEYS.length; k++) {
        const v = map[0][k];
        if ((v & 0xff00) !== KC_SCRIPT) continue;
        const to = oldToNew.get(v & 0xff);
        const target = to !== undefined ? KC_SCRIPT | to : KEYS[k].hid;
        if (target !== v) {
          await api.dev.writeKeymap(0, k, target);
          api.setKeymap(0, k, target);
          say(true, to !== undefined ? `${KEYS[k].label} follows its script` : `${KEYS[k].label} back to its normal key (no feature binds it now)`);
        }
      }
      for (const bd of bindings) {
        await api.dev.writeKeymap(0, bd.key, KC_SCRIPT | bd.slot);
        api.setKeymap(0, bd.key, KC_SCRIPT | bd.slot);
      }
      const after = await api.dev.readKeymap();
      for (const bd of bindings) {
        const ok = after[0][bd.key] === (KC_SCRIPT | bd.slot);
        say(ok, `${bd.bind.toUpperCase()} → ${bd.name.replace("CFG · ", "")}${ok ? "" : " (not stored)"}`);
      }

      // SnapTap is the keyboard's SOCD: last input wins, on W/S and on A/D (SOCD slots 0 and 1)
      const socd = [...st.socd];
      const snapPair = (x: string, y: string) => ({ a: keyIndex(x) ?? 255, b: keyIndex(y) ?? 255, mode: 1 });
      const off = { a: 255, b: 255, mode: 0 };
      socd[0] = cfg.master && cfg.snapTap ? snapPair("w", "s") : off;
      socd[1] = cfg.master && cfg.snapTap ? snapPair("a", "d") : off;
      await api.dev.writeSocd(socd);
      const socdBack = await api.dev.readSocd(st.socd.length);
      const socdOk = [0, 1].every((i) => socdBack[i].a === socd[i].a && socdBack[i].b === socd[i].b && socdBack[i].mode === socd[i].mode);
      say(socdOk, cfg.master && cfg.snapTap ? "SnapTap on: W/S and A/D, last input wins" : "SnapTap off: W/S and A/D back to normal");
      if (!socdOk) throw new Error("The keyboard did not keep the SnapTap pairs.");
      api.setSocd(socd);
      say(true, "Done");
    } catch (e) {
      say(false, e instanceof ScriptError ? e.message : String((e as Error).message ?? e));
    } finally { setBusy(false); }
  };

  const exportCfg = () => {
    const url = URL.createObjectURL(new Blob([cfgToText(c)], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url; a.download = "config.cfg"; a.click();
    URL.revokeObjectURL(url);
  };

  const importCfg = async (f: File) => {
    try { set(cfgFromText(await f.text(), c)); setSteps([{ ok: true, text: "Loaded config.cfg. Press Apply to put it on the keyboard." }]); }
    catch { setSteps([{ ok: false, text: "That file is not a config.cfg." }]); }
  };

  const keyRow = (label: string, owner: "lurch" | "turboLoot" | "turboJump" | "superglide", field: "trigger" | "key" | "bind", name: string, self: string) => {
    const conflict = conflictOf(self, name);
    return (
      <div className="cfg-key">
        <span className="cfg-label">{label}</span>
        <KeyListener name={name} onPick={(picked) => setKeyName(field, owner, picked)} />
        {TYPING_KEYS.has(name) && (
          <span className="err-inline cfg-warn">{name.toUpperCase()} stops doing its own job while a feature uses it. Pick another key unless you want that.</span>
        )}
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
      <Slider min={lo} max={hi} value={value} onCommit={flushSync} onChange={onChange} />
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
          <button className="btn primary" disabled={busy || !supported} onClick={flushSync}>{busy ? "Syncing…" : "Sync now"}</button>
          <button className="btn" onClick={exportCfg}>Export config.cfg</button>
          <button className="btn" onClick={() => file.current?.click()}>Import</button>
          <input ref={file} type="file" accept=".cfg,text/plain" hidden onChange={(e) => {
            const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void importCfg(f);
          }} />
        </div>
      </div>

      {steps.length > 0 && (
        <section className="card cfg-log" aria-live="polite">
          <h4 className="cfg-title">Apply</h4>
          <ul>{steps.map((st2, i) => <li key={i} className={st2.ok ? "ok" : "bad"}>{st2.ok ? "✓" : "✗"} {st2.text}</li>)}</ul>
        </section>
      )}

      <section className="card cfg-group cfg-master">
        <Toggle label="All cfg features" on={c.master} onChange={(master) => set({ ...c, master })} />
        <p className="hint">{c.master ? "On: the features below run on the keyboard when you press Apply." : "Off: Apply removes every cfg script from the keyboard."}</p>
      </section>

      <section className="card cfg-group cfg-live">
        <h4 className="cfg-title">Live keys</h4>
        <p className="hint">{pressed.length ? `Pressed now: ${pressed.join(" + ")}` : "Press a key on the keyboard to see it here."}</p>
      </section>

      <section className="card cfg-group">
        <h4 className="cfg-title">Features</h4>
        <Toggle label="Lurch Strafing" on={c.lurch.enabled} onChange={(on) => set({ ...c, lurch: { ...c.lurch, enabled: on } })} />
        <p className="hint">Spams movement keys to change air-strafe directions.</p>
        {c.lurch.enabled && (
          <div className="cfg-children">
            {keyRow("Trigger Key", "lurch", "trigger", c.lurch.trigger, "Lurch Trigger")}
            <Toggle label="Watch the trigger key (it keeps its own job)" on={c.lurch.watch}
              onChange={(watch) => set({ ...c, lurch: { ...c.lurch, watch } })} />
            <p className="hint">{c.lurch.watch ? "Lurch runs while the key is held, and the key still types its normal key." : "The key is bound to Lurch and no longer types its own key."}</p>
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
            <Toggle label="Watch the loot key (it keeps its own job)" on={c.turboLoot.watch}
              onChange={(watch) => set({ ...c, turboLoot: { ...c.turboLoot, watch } })} />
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
            <Toggle label="Watch the jump key (it keeps its own job)" on={c.turboJump.watch}
              onChange={(watch) => set({ ...c, turboJump: { ...c.turboJump, watch } })} />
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
              <Slider min={30} max={300} value={c.superglide.fps} onCommit={flushSync} onChange={(fps) => set({ ...c, superglide: { ...c.superglide, fps } })} />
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
              <Slider min={1} max={20} value={c.jitter.ms} onCommit={flushSync} onChange={(ms) => set({ ...c, jitter: { ...c.jitter, ms } })} />
            </Row>
            <p className="hint">Randomizes spam and turbo delays by +/- this amount.</p>
          </div>
        )}
      </section>

      <p className="hint">Installed scripts: {CFG_SCRIPT_NAMES.filter((n) => st.scripts.some((s) => s.name === n)).length} of {CFG_SCRIPT_NAMES.length}</p>
    </div>
  );
}
