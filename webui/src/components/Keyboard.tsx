import { useEffect, useRef } from "react";
import layout from "../../../docs/layout.json";

export interface LayoutKey { i: number; index: number; name: string; label: string; x: number; y: number; w: number; hid: number }
export const KEYS = layout.keys as LayoutKey[];

interface Props {
  selected?: Set<number>;
  onSelect?: (next: Set<number>) => void;
  single?: boolean;
  label?: (i: number) => string;
  fill?: (i: number) => number | undefined;       // 0..1 travel bar
  color?: (i: number) => string | undefined;      // LED colour swatch
  active?: (i: number) => boolean;                // key currently down
  muted?: (i: number) => boolean;                 // render dimmed
  sub?: (i: number) => string | undefined;        // small secondary text
  onKey?: (i: number) => void;                    // click handler instead of selection
}

export default function Keyboard({ selected, onSelect, single, label, fill, color, active, muted, sub, onKey }: Props) {
  const drag = useRef<{ adding: boolean; base: Set<number> } | null>(null);

  useEffect(() => {
    const up = () => { drag.current = null; };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  const down = (i: number, e: React.PointerEvent) => {
    if (onKey) { onKey(i); return; }
    if (!onSelect || !selected) return;
    if (single) { onSelect(new Set([i])); return; }
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    const base = multi ? new Set(selected) : new Set<number>();
    const adding = multi ? !selected.has(i) : true;
    adding ? base.add(i) : base.delete(i);
    drag.current = { adding, base };
    onSelect(new Set(base));
  };

  const enter = (i: number) => {
    const d = drag.current;
    if (!d || !onSelect) return;
    d.adding ? d.base.add(i) : d.base.delete(i);
    onSelect(new Set(d.base));
  };

  return (
    <div className="kb" onContextMenu={(e) => e.preventDefault()}>
      {KEYS.map((k) => {
        const f = fill?.(k.i);
        const c = color?.(k.i);
        const s = sub?.(k.i);
        const cls = ["key", selected?.has(k.i) ? "sel" : "", active?.(k.i) ? "on" : "", muted?.(k.i) ? "dim" : ""].join(" ");
        return (
          <div
            key={k.i}
            className={cls}
            style={{ left: `calc(${k.x} * var(--u))`, top: `calc(${k.y} * var(--u))`, width: `calc(${k.w} * var(--u) - var(--gap))` }}
            onPointerDown={(e) => down(k.i, e)}
            onPointerEnter={() => enter(k.i)}
          >
            {c !== undefined && <span className="swatch" style={{ background: c }} />}
            {f !== undefined && <span className="fillbar" style={{ height: `${Math.round(f * 100)}%` }} />}
            <span className="cap">{label ? label(k.i) : k.label}</span>
            {s && <span className="sub">{s}</span>}
          </div>
        );
      })}
    </div>
  );
}
