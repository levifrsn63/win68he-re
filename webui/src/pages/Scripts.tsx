import { useConfirmation } from "../components/Confirmation";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Api } from "../App";
import Keyboard from "../components/Keyboard3D";
import { KEYS } from "../components/Keyboard";
import CodeEditor from "../components/CodeEditor";
import { useLedPreview } from "../useLedPreview";
import { buildBlob, check, compileAll, type ScriptSource } from "../script/compiler";
import { ScriptSim, type OutEvent } from "../script/vm";
import { codeName, keyIndex } from "../script/keynames";
import { EXAMPLES, REFERENCE } from "../script/examples";
import { KC_SCRIPT, SCRIPT_MAX, SCRIPT_PROTOCOL } from "../script/opcodes";
import { Slider } from "../components/controls";

const STARTER: ScriptSource = { name: EXAMPLES[0].name, src: EXAMPLES[0].src };

export default function Scripts({ api }: { api: Api }) {
  const { ask, confirmation } = useConfirmation();
  const { st, travelMm } = api;
  const [scripts, setScripts] = useState<ScriptSource[]>(() => (st.scripts.length ? st.scripts : [STARTER]));
  const [cur, setCur] = useState(0);
  const [saved, setSaved] = useState(JSON.stringify(st.scripts));
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [managerBusy, setManagerBusy] = useState(false);
  const [managerStatus, setManagerStatus] = useState("");
  const canManage = st.info.proto >= 3;
  const [previewKey, setPreviewKey] = useState(0);
  const previewDown = useRef(new Set<number>());
  const [showRef, setShowRef] = useState(false);
  const [showEx, setShowEx] = useState(false);
  const leds = useLedPreview(api);

  const importFile = useRef<HTMLInputElement>(null);
  const s = scripts[cur];
  const opt = { travelMm };
  const err = useMemo(() => check(s.src, opt), [s.src, travelMm]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(scripts) !== saved;

  const edit = (patch: Partial<ScriptSource>) => setScripts(scripts.map((x, i) => (i === cur ? { ...x, ...patch } : x)));

  // keys on the base layer that run this script
  const bound = new Set(st.keymap[0].map((c, i) => (c === (KC_SCRIPT | cur) ? i : -1)).filter((i) => i >= 0));
  const toggleBind = (i: number) => {
    const isBound = st.keymap[0][i] === (KC_SCRIPT | cur);
    api.setKeymap(0, i, isBound ? KEYS[i].hid : KC_SCRIPT | cur);
  };

  const save = async (draft = scripts): Promise<boolean> => {
    try {
      setSaving(true);
      setStatus("Saving…");
      const blob = buildBlob(draft, opt);
      if (blob[4] === 2 && st.info.proto < SCRIPT_PROTOCOL)
        throw new Error("Sequences and await require firmware 0.5.0 or later");
      await api.dev.uploadScripts(blob, (f) => setStatus(`Saving ${Math.round(f * 100)}%`));
      api.rememberScripts(draft);
      setSaved(JSON.stringify(draft));
      setStatus("Saved to keyboard");
      return true;
    } catch (e) {
      setStatus(String((e as Error).message ?? e));
      return false;
    } finally { setSaving(false); }
  };

  const add = (src?: ScriptSource) => {
    if (scripts.length >= SCRIPT_MAX) return;
    setScripts([...scripts, src ?? { name: `Script ${scripts.length + 1}`, src: "on press {\n  \n}" }]);
    setCur(scripts.length);
  };

  const resetEditor = (loaded: ScriptSource[]) => {
    setScripts(loaded.length ? loaded : [STARTER]);
    setCur(0);
  };

  const manage = async (action: () => Promise<void>) => {
    setManagerBusy(true);
    setManagerStatus("");
    try { await action(); } catch (error) { setManagerStatus(String(error)); }
    finally { setManagerBusy(false); }
  };

  const readInstalled = async () => {
    if (dirty && !await ask({ title: "Read from the keyboard?", action: "Discard and read",
      detail: "The unsaved changes in the editor will be discarded." })) return;
    return manage(async () => {
      const loaded = await api.reload();
      resetEditor(loaded.scripts);
      setSaved(JSON.stringify(loaded.scripts));
      setStatus("");
      setManagerStatus("Read scripts and bindings from the keyboard.");
    });
  };

  const forgetBindings = (removed?: number) => {
    st.keymap.forEach((row, layer) => row.forEach((code, key) => {
      if ((code & 0xff00) !== KC_SCRIPT) return;
      const slot = code & 0xff;
      if (removed === undefined || slot === removed) api.setKeymap(layer, key, layer === 0 ? KEYS[key].hid : 1);
      else if (slot > removed) api.setKeymap(layer, key, KC_SCRIPT | (slot - 1));
    }));
  };

  const remove = async (slot = cur, clear = false) => {
    if (!await ask({
      title: clear ? "Clear installed scripts?" : "Remove this script?",
      action: clear ? "Clear scripts" : "Remove script",
      detail: clear && dirty ? "This clears installed scripts, their bindings, and unsaved drafts."
        : "The affected key bindings will also be removed.",
    })) return;
    const remaining = clear ? [] : st.scripts.filter((_, i) => i !== slot);
    await manage(async () => {
      if (!await save(remaining)) throw new Error("Could not save the updated script list. See the editor status.");
      forgetBindings(clear ? undefined : slot);
      resetEditor(remaining);
      setManagerStatus(clear ? "Installed scripts cleared." : "Installed script removed.");
    });
  };

  const exportScripts = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(scripts, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "win68he-scripts.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importScripts = async (file: File) => {
    try {
      if (file.size > 32768) throw new Error("Script backup is too large");
      const draft: unknown = JSON.parse(await file.text());
      if (!Array.isArray(draft) || !draft.length || draft.length > SCRIPT_MAX ||
          !draft.every((s) => s && typeof s.name === "string" && typeof s.src === "string"))
        throw new Error("Expected a WIN68 HE script backup");
      buildBlob(draft, opt);
      if (dirty && !await ask({ title: "Replace the editor drafts?", action: "Load file",
        detail: "The unsaved scripts in the editor will be discarded." })) return;
      setScripts(draft.map(({ name, src }) => ({ name, src })));
      setCur(0);
      setStatus("Backup loaded. Save to write it to the keyboard.");
    } catch (error) {
      setStatus(String(error instanceof Error ? error.message : error));
    }
  };

  // ---- preview ----
  const [events, setEvents] = useState<OutEvent[]>([]);
  const [, setFrame] = useState(0);
  const holding = useRef(false);
  const [depth, setDepth] = useState(travelMm);
  const depthRef = useRef(depth);
  depthRef.current = depth;
  const triggerKey = [...bound][0] ?? KEYS.findIndex((k) => k.hid === 0x0a);   // preview "self" on G if unbound

  const sim = useMemo(() => {
    if (err) return null;
    return new ScriptSim(compileAll([{ name: "", src: s.src }], { travelMm }), triggerKey, {
      held: () => holding.current,
      travel: () => (holding.current ? (depthRef.current / travelMm) * 100 : 0),
      keyDown: (k) => previewDown.current.has(k) || (k === triggerKey && holding.current),
    });
  }, [s.src, err, triggerKey, travelMm]);

  useEffect(() => {
    holding.current = false;
    previewDown.current.clear();
    setEvents([]);
    if (!sim) return;
    let n = 0;
    const id = setInterval(() => {
      sim.tick();
      if (sim.events.length) {
        const fresh = sim.events.splice(0);          // drain outside the updater (StrictMode runs updaters twice)
        setEvents((e) => [...e, ...fresh].slice(-200));
      }
      if (++n % 16 === 0) setFrame((f) => (f + 1) % 1e6);   // ~30 fps redraw
    }, 2);
    return () => clearInterval(id);
  }, [sim]);

  const pressPreview = (down: boolean) => {
    if (down && !holding.current) sim?.input(triggerKey);
    holding.current = down;
    sim?.start(0, down);
  };

  const previewInput = (event: React.KeyboardEvent<HTMLInputElement>, down: boolean) => {
    const match = /^(?:Key|Digit)([A-Z0-9])$/.exec(event.code);
    const aliases: Record<string, string> = {
      ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
      Escape: "esc", ControlLeft: "ctrl", ControlRight: "rctrl", ShiftLeft: "shift",
      ShiftRight: "rshift", AltLeft: "alt", AltRight: "ralt", MetaLeft: "win", MetaRight: "rwin",
      BracketLeft: "lbracket", BracketRight: "rbracket",
    };
    const key = keyIndex(match?.[1] ?? aliases[event.code] ?? event.code);
    if (key === undefined || event.code === "Tab") return;
    event.preventDefault();
    if (down && !previewDown.current.has(key)) {
      previewDown.current.add(key);
      sim?.input(key);
      sim?.tick();
    } else if (!down) previewDown.current.delete(key);
  };

  const typed = useMemo(() => renderTyped(events), [events]);
  const ledColor = (i: number) => {
    const o = sim?.leds.get(i);
    return o ? `rgb(${o.join(",")})` : leds[i];
  };

  return (
    <div className="page">
      {confirmation}
      <section className="card script-manager" aria-labelledby="installed-scripts">
        <div className="manager-heading">
          <div><h2 id="installed-scripts">Installed scripts</h2>
            <p>{st.scripts.length} of {SCRIPT_MAX} slots used{dirty ? " · Unsaved editor changes" : ""}</p></div>
          <div className="btnrow">
            <button className="btn" disabled={!canManage || saving || managerBusy} onClick={readInstalled}>Read keyboard</button>
            <button className="btn" disabled={!canManage || saving || managerBusy} onClick={() => manage(async () => {
              await api.dev.stopScripts(); sim?.stopAll(); setManagerStatus("All scripts stopped.");
            })}>Stop scripts</button>
            <button className="btn danger" disabled={!st.scripts.length || saving || managerBusy} onClick={() => remove(0, true)}>
              Clear installed
            </button>
          </div>
        </div>
        {!canManage && <p className="hint">Update the keyboard firmware to manage scripts.</p>}
        {canManage && !st.scripts.length && <p className="hint">No scripts on this keyboard. Save from the editor to install one.</p>}
        {st.scripts.map((script, slot) => {
          const bindings = st.keymap.flatMap((row, layer) => row.flatMap((code, key) =>
            code === (KC_SCRIPT | slot) ? [(layer === 0 ? "Base " : "Fn ") + KEYS[key].label] : []));
          return <div className="installed-row" key={slot}>
            <div><strong>{script.name || "Untitled script"}</strong>
              <p>{bindings.join(", ") || "No key bindings"}</p></div>
            <div className="btnrow">
              <button className="btn" disabled={saving || managerBusy || dirty} onClick={() => setCur(slot)}>Edit</button>
              <button className="btn" disabled={saving || managerBusy} onClick={() => manage(async () => {
                await api.dev.runScript(slot); setManagerStatus("Run requested for " + (script.name || "the script") + ".");
              })}>Run installed</button>
              <button className="btn danger" disabled={saving || managerBusy || dirty} onClick={() => remove(slot)}>Remove</button>
            </div>
          </div>;
        })}
        {managerStatus && <p role="status">{managerStatus}</p>}
      </section>
      <Keyboard
        selected={bound}
        onSelect={() => {}}
        onKey={toggleBind}
        color={ledColor}
        active={(i) => !!api.live?.down[i]}
      />
      <div className="selbar">
        <span className="scope">{bound.size ? [...bound].map((i) => KEYS[i].label).join(", ") : "Not bound"}</span>
        <span className="muted">{bound.size ? "runs this script — click keys to change" : "Click keys on the board to run this script"}</span>
      </div>

      <fieldset className="scripts-workspace" disabled={saving || managerBusy}>
      <div className="script-tabs">
        {scripts.map((x, i) => (
          <button key={i} className={i === cur ? "on" : ""} onClick={() => setCur(i)}>{x.name || `Script ${i + 1}`}</button>
        ))}
        {scripts.length < SCRIPT_MAX && <button className="add" onClick={() => add()}>+</button>}
        <div className="spacer" />
        <div className="menu-wrap">
          <button className="link" onClick={() => setShowEx(!showEx)}>Examples</button>
          {showEx && (
            <div className="menu">
              {EXAMPLES.map((ex) => (
                <button key={ex.name} onClick={() => { add({ name: ex.name, src: ex.src }); setShowEx(false); }}>
                  <b>{ex.name}</b><span>{ex.about}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button className="link" onClick={exportScripts}>Export</button>
        <button className="link" onClick={() => importFile.current?.click()}>Import</button>
        <input ref={importFile} type="file" accept=".json,application/json" hidden onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void importScripts(file);
        }} />
        <button className="link" onClick={() => setShowRef(!showRef)}>{showRef ? "Hide reference" : "Reference"}</button>
      </div>

      <div className="script-grid">
        <section className="panel script-edit">
          <div className="script-head">
            <input className="name" value={s.name} onChange={(e) => edit({ name: e.target.value })} placeholder="Name" />
            {scripts.length > 1 && cur >= st.scripts.length && <button className="link" onClick={() => {
              setScripts(scripts.filter((_, i) => i !== cur));
              setCur(Math.max(0, cur - 1));
            }}>Delete draft</button>}
          </div>
          <CodeEditor value={s.src} onChange={(src) => edit({ src })} errorLine={err?.line} />
          <div className="script-foot">
            {err ? <span className="err-inline">Line {err.line}: {err.message}</span> : <span className="ok-inline">Ready</span>}
            <div className="spacer" />
            <span className="muted">{status}</span>
            <button className="btn primary" disabled={saving || !!err || !dirty} onClick={() => save()}>{dirty ? "Save to keyboard" : "Saved"}</button>
          </div>
          {showRef && (
            <dl className="ref">
              {REFERENCE.map(([a, b]) => (<div key={a}><dt><code>{a}</code></dt><dd>{b}</dd></div>))}
            </dl>
          )}
        </section>

        <section className="panel preview">
          <h3>Preview</h3>
          <p className="hint">Use the simulated keys to test input and inspect script output.</p>
          <button
            className={holding.current ? "hold on" : "hold"}
            disabled={!sim}
            onPointerDown={() => pressPreview(true)}
            onPointerUp={() => pressPreview(false)}
            onPointerLeave={() => holding.current && pressPreview(false)}
            onPointerCancel={() => holding.current && pressPreview(false)}
          >
            {holding.current ? "Holding" : "Hold to test"}
          </button>
          <div className="row">
            <div className="row-head"><span>Press depth</span><span className="val">{depth.toFixed(1)} mm</span></div>
            <Slider min={0.1} max={travelMm} step={0.1} value={depth} onChange={setDepth} />
          </div>
          <input aria-label="Preview keyboard input" placeholder="Focus here and press keys" readOnly
            onKeyDown={(e) => previewInput(e, true)} onKeyUp={(e) => previewInput(e, false)}
            onBlur={() => previewDown.current.clear()} />
          <div className="btnrow">
            <select aria-label="Simulated physical key" value={previewKey} onChange={(e) => setPreviewKey(Number(e.target.value))}>
              {KEYS.map((k) => <option key={k.i} value={k.i}>{k.label}</option>)}
            </select>
            <button className="btn" disabled={!sim} onClick={() => {
              previewDown.current.add(previewKey);
              sim?.input(previewKey);
              sim?.tick();
              previewDown.current.delete(previewKey);
            }}>Tap preview key</button>
          </div>
          <div className="out">
            <div className="out-head"><span>Output</span><button className="link" onClick={() => setEvents([])}>Clear</button></div>
            <div className="typed">{typed || <span className="muted">Nothing yet</span>}</div>
            <div className="timeline">
              {events.slice(-14).map((e, i) => (
                <div key={i} className={e.down ? "ev down" : "ev"}>
                  <span className="sign">{e.down ? "↓" : "↑"}</span>
                  <span>{codeName(e.code)}</span>
                  <span className="muted">{e.t} ms</span>
                </div>
              ))}
            </div>
          </div>
          <div className="btnrow">
            <button className="btn" disabled={dirty || saving} title={dirty ? "Save first" : ""} onClick={() => api.dev.runScript(cur)}>Run on keyboard</button>
            <button className="btn" onClick={() => { api.dev.stopScripts(); sim?.stopAll(); }}>Stop all</button>
          </div>
        </section>
      </div>
      </fieldset>
    </div>
  );
}

/** Turn key events into what would appear in a text box. */
function renderTyped(ev: OutEvent[]): string {
  let out = "", shift = false;
  const held = new Set<number>();
  for (const e of ev) {
    if (e.code === 0xe1 || e.code === 0xe5) { shift = e.down; continue; }
    if (!e.down) { held.delete(e.code); continue; }
    held.add(e.code);
    const mods = [...held].filter((c) => c >= 0xe0 && c <= 0xe7 && c !== 0xe1 && c !== 0xe5);
    const c = e.code;
    if (mods.length || c > 0xff) { out += ` [${[...mods.map(codeName), codeName(c)].join("+")}] `; continue; }
    if (c >= 0x04 && c <= 0x1d) out += String.fromCharCode((shift ? 65 : 97) + c - 4);
    else if (c >= 0x1e && c <= 0x27) out += shift ? "!@#$%^&*()"[c - 0x1e] : "1234567890"[c - 0x1e];
    else if (c === 0x2c) out += " ";
    else if (c === 0x28) out += "⏎";
    else if (c === 0x2a) out = out.slice(0, -1);
    else {
      const sym: Record<number, [string, string]> = { 0x2d: ["-", "_"], 0x2e: ["=", "+"], 0x2f: ["[", "{"], 0x30: ["]", "}"], 0x31: ["\\", "|"], 0x33: [";", ":"], 0x34: ["'", '"'], 0x35: ["`", "~"], 0x36: [",", "<"], 0x37: [".", ">"], 0x38: ["/", "?"] };
      out += sym[c] ? sym[c][shift ? 1 : 0] : ` [${codeName(c)}] `;
    }
  }
  return out.slice(-160);
}
