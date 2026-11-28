import type { Api } from "../App";
import { GROUPS, codeName } from "../keycodes";

const CODES = GROUPS.filter((g) => !["Basic", "Lighting"].includes(g.name)).flatMap((g) => g.codes);

/** Editor for one two-stage (DKS) slot: one key past actuation, another past a deeper point. */
export default function Dks({ api, slot }: { api: Api; slot: number }) {
  const d = api.st.dks[slot];
  if (!d) return null;
  const set = (patch: Partial<typeof d>) => api.setDks(slot, { ...d, ...patch });
  const pickKey = (value: number, on: (c: number) => void) => (
    <select value={value} onChange={(e) => on(Number(e.target.value))}>
      <option value={0}>Nothing</option>
      {CODES.map((c) => <option key={c.code} value={c.code}>{codeName(c.code)}</option>)}
    </select>
  );
  const mm = (d.deep / 255) * api.travelMm;
  return (
    <div className="dks">
      <label><span className="muted">Press</span>{pickKey(d.a, (a) => set({ a }))}</label>
      <label><span className="muted">Deep</span>{pickKey(d.b, (b) => set({ b }))}</label>
      <label>
        <span className="muted">At {mm.toFixed(2)} mm</span>
        <input type="range" min={40} max={250} value={d.deep} onChange={(e) => set({ deep: Number(e.target.value) })} />
      </label>
      <label>
        <span className="muted">Deep press</span>
        <select value={d.mode} onChange={(e) => set({ mode: Number(e.target.value) })}>
          <option value={0}>Adds the second key</option>
          <option value={1}>Swaps to the second key</option>
        </select>
      </label>
    </div>
  );
}
