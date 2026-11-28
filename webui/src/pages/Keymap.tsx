import { useState } from "react";
import type { Api } from "../App";
import { useBoard } from "../board";
import { KEYS } from "../components/Keyboard";
import { Segmented } from "../components/controls";
import { GROUPS, GROUPS_V8, MODS, codeLabel, codeName } from "../keycodes";
import Dks from "./Dks";

export default function Keymap({ api }: { api: Api }) {
  const { st } = api;
  const [layer, setLayer] = useState(0);
  const [key, setKey] = useState<number | null>(null);
  const [group, setGroup] = useState(GROUPS[1].name);

  const scriptName = (c: number) => ((c & 0xff00) === 0x0300 ? st.scripts[c & 0xff]?.name ?? `Script ${(c & 0xff) + 1}` : null);
  const groups = [
    ...GROUPS,
    ...(st.profile ? GROUPS_V8 : []),
    ...(st.scripts.length ? [{ name: "Scripts", codes: st.scripts.map((s, n) => ({ code: 0x0300 | n, label: s.name.slice(0, 8), name: s.name })) }] : []),
  ];
  const label = (i: number) => {
    const c = st.keymap[layer][i];
    const sn = scriptName(c);
    if (sn) return sn.slice(0, 6);
    if (layer === 1 && c === 0x0001) return codeLabel(st.keymap[0][i]);
    return codeLabel(c);
  };
  const dim = (i: number) => layer === 1 && st.keymap[1][i] === 0x0001;
  const current = key !== null ? st.keymap[layer][key] : null;
  const modTap = current !== null && (current & 0xf800) === 0x4000;
  const base = current === null ? 0 : modTap ? current & 0xff : current;
  const canHold = !!st.profile && base >= 0x04 && base < 0xe0;
  const hold = modTap ? (current! >> 8) & 7 : -1;
  const pick = (code: number) => {
    if (key === null) return;
    api.setKeymap(layer, key, hold >= 0 && code >= 0x04 && code < 0xe0 ? 0x4000 | (hold << 8) | code : code);
  };

  useBoard({
    selected: key === null ? new Set() : new Set([key]),
    onSelect: (s) => setKey([...s][0] ?? null),
    single: true,
    label,
    muted: dim,
  });
  const codes = (groups.find((g) => g.name === group) ?? groups[1]).codes.filter((c) => layer === 1 || c.code !== 0x0001);

  return (
    <div className="page">
      <div className="selbar">
        <Segmented options={[{ value: 0, label: "Base" }, { value: 1, label: "Fn layer" }]} value={layer} onChange={setLayer} />
      </div>

      <div className={key === null ? "panel picker idle" : "panel picker"}>
        <nav className="groups">
          {groups.map((g) => (
            <button key={g.name} className={g.name === group ? "on" : ""} onClick={() => setGroup(g.name)}>{g.name}</button>
          ))}
        </nav>
        <div className="chips" key={group}>
          {codes.map((c) => (
            <button key={c.code} disabled={key === null} className={c.code === base && key !== null ? "chip on" : "chip"}
              title={c.name ?? c.label} onClick={() => pick(c.code)}>
              {c.label || c.name}
            </button>
          ))}
        </div>
        <aside className="key-detail">
          {key === null ? <p className="muted">Pick a key on the board</p> : (
            <>
              <span className="label">{layer ? "Fn + " : ""}{KEYS[key].label} sends</span>
              <b className="key-sends">{scriptName(current!) ?? codeName(current!)}</b>
              {canHold && (
                <label className="when-held">
                  <span className="muted">When held</span>
                  <select value={hold} onChange={(e) => {
                    const m = Number(e.target.value);
                    api.setKeymap(layer, key, m < 0 ? base : 0x4000 | (m << 8) | base);
                  }}>
                    <option value={-1}>Same key</option>
                    {MODS.map((m, i) => <option key={m} value={i}>{m}</option>)}
                  </select>
                </label>
              )}
              {(current! & 0xf000) === 0x5000 && <Dks api={api} slot={current! & 7} />}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
