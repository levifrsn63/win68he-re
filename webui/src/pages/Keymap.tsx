import { useState } from "react";
import type { Api } from "../App";
import Keyboard from "../components/Keyboard3D";
import { useLedPreview } from "../useLedPreview";
import { Segmented } from "../components/controls";
import { GROUPS, codeLabel, codeName } from "../keycodes";

export default function Keymap({ api }: { api: Api }) {
  const { st, live } = api;
  const [layer, setLayer] = useState(0);
  const leds = useLedPreview(api);
  const [key, setKey] = useState<number | null>(null);
  const [group, setGroup] = useState(GROUPS[1].name);

  const scriptName = (c: number) => ((c & 0xff00) === 0x0300 ? st.scripts[c & 0xff]?.name ?? `Script ${(c & 0xff) + 1}` : null);
  const groups = st.scripts.length
    ? [...GROUPS, { name: "Scripts", codes: st.scripts.map((s, n) => ({ code: 0x0300 | n, label: s.name.slice(0, 8), name: s.name })) }]
    : GROUPS;
  const label = (i: number) => {
    const c = st.keymap[layer][i];
    const sn = scriptName(c);
    if (sn) return sn.slice(0, 6);
    if (layer === 1 && c === 0x0001) return codeLabel(st.keymap[0][i]);
    return codeLabel(c);
  };
  const dim = (i: number) => layer === 1 && st.keymap[1][i] === 0x0001;
  const current = key !== null ? st.keymap[layer][key] : null;

  return (
    <div className="page">
      <div className="selbar">
        <Segmented options={[{ value: 0, label: "Base" }, { value: 1, label: "Fn" }]} value={layer} onChange={setLayer} />
        <div className="spacer" />
        <span className="muted">{key === null ? "Click a key, then choose what it sends" : <>Sends <b className="kbd">{scriptName(current!) ?? codeName(current!)}</b></>}</span>
      </div>
      <div className={layer === 1 ? "layer-fn" : ""}>
        <Keyboard
          selected={key === null ? new Set() : new Set([key])}
          onSelect={(s) => setKey([...s][0] ?? null)}
          single
          color={(i) => leds[i]}
          label={label}
          muted={dim}
          active={(i) => !!live?.down[i]}
        />
      </div>

      {key !== null && (
        <div className="panel picker">
          <nav className="groups">
            {groups.map((g) => (
              <button key={g.name} className={g.name === group ? "on" : ""} onClick={() => setGroup(g.name)}>{g.name}</button>
            ))}
          </nav>
          <div className="chips">
            {(groups.find((g) => g.name === group) ?? groups[1]).codes
              .filter((c) => layer === 1 || c.code !== 0x0001)
              .map((c) => (
                <button
                  key={c.code}
                  className={c.code === current ? "chip on" : "chip"}
                  title={c.name ?? c.label}
                  onClick={() => api.setKeymap(layer, key, c.code)}
                >
                  {c.label || c.name}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
