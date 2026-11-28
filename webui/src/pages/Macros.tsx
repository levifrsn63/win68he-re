import { useState } from "react";
import type { Api } from "../App";
import { KEYS } from "../components/Keyboard";
import { Toggle } from "../components/controls";
import { buildBlob, ScriptError } from "../script/compiler";
import { EXAMPLES } from "../script/examples";
import { KC_SCRIPT, SCRIPT_MAX, SCRIPT_PROTO_V4 } from "../script/opcodes";

/** Macros: the script library, installed onto the keyboard and bound to a key. They run with no computer attached. */
export default function Macros({ api }: { api: Api }) {
  const { st } = api;
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const supported = st.info.proto >= SCRIPT_PROTO_V4;

  const installedIndex = (name: string) => st.scripts.findIndex((s) => s.name === name);

  const install = async (name: string, src: string): Promise<number> => {
    const existing = installedIndex(name);
    if (existing >= 0) return existing;
    if (st.scripts.length >= SCRIPT_MAX) throw new Error(`The keyboard holds ${SCRIPT_MAX} macros. Remove one on the Scripts page first.`);
    const draft = [...st.scripts, { name, src }];
    const blob = buildBlob(draft, { travelMm: api.travelMm });
    await api.dev.uploadScripts(blob);
    api.rememberScripts(draft);
    return draft.length - 1;
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setMessage("");
    try { await fn(); }
    catch (e) { setMessage(e instanceof ScriptError ? e.message : String((e as Error).message ?? e)); }
    finally { setBusy(""); }
  };

  const boundKey = (slot: number) => st.keymap[0].findIndex((code) => code === (KC_SCRIPT | slot));

  return (
    <div className="page">
      <section className="card macro-switch">
        <div>
          <h3>Macros</h3>
          <p className="hint">Hold Fn and ↑ on the keyboard to switch them on or off. The switch here does the same.</p>
        </div>
        <Toggle label={st.light.scriptsOff ? "Off" : "On"} on={!st.light.scriptsOff}
          onChange={(on) => api.setLight({ scriptsOff: !on })} />
      </section>

      {!supported && (
        <p className="err">Macros need firmware 0.9.0 or later. Update it on the Firmware page.</p>
      )}

      <div className="macro-grid">
        {EXAMPLES.map((ex) => {
          const slot = installedIndex(ex.name);
          const key = slot >= 0 ? boundKey(slot) : -1;
          return (
            <article key={ex.name} className={slot >= 0 ? "card macro installed" : "card macro"}>
              <header>
                <h3>{ex.name}</h3>
                {slot >= 0 && <span className="state ok">Installed</span>}
              </header>
              <p className="hint">{ex.about}</p>
              <div className="macro-actions">
                {slot < 0 ? (
                  <button className="btn primary" disabled={!supported || !!busy}
                    onClick={() => run(ex.name, async () => { await install(ex.name, ex.src); })}>
                    {busy === ex.name ? "Installing…" : "Install"}
                  </button>
                ) : (
                  <select aria-label={`Key for ${ex.name}`} value={key} disabled={!!busy}
                    onChange={(e) => run(ex.name, async () => {
                      const k = Number(e.target.value);
                      if (k >= 0) api.setKeymap(0, k, KC_SCRIPT | slot);
                    })}>
                    <option value={-1}>No key</option>
                    {KEYS.map((k) => <option key={k.i} value={k.i}>{k.label}</option>)}
                  </select>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {message && <p role="alert" className="err">{message}</p>}
    </div>
  );
}
