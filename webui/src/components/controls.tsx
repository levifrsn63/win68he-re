import { useLayoutEffect, useRef, type ReactNode } from "react";

export function Row({ label, value, children }: { label: string; value?: ReactNode; children: ReactNode }) {
  return (
    <div className="row">
      <div className="row-head">
        <span>{label}</span>
        {value !== undefined && <span className="val">{value}</span>}
      </div>
      {children}
    </div>
  );
}

export function Slider({ value, min, max, step = 1, onChange, onCommit }: {
  value: number; min: number; max: number; step?: number;
  onChange: (v: number) => void; onCommit?: () => void;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range" className="slider" min={min} max={max} step={step} value={value}
      style={{ "--p": `${pct}%` } as React.CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={onCommit} onKeyUp={onCommit}
    />
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <button type="button" role="switch" aria-checked={on} className={on ? "sw on" : "sw"} onClick={() => onChange(!on)}>
        <span />
      </button>
    </label>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const first = useRef(true);
  const index = options.findIndex((o) => o.value === value);

  useLayoutEffect(() => {
    const el = host.current, t = thumb.current;
    if (!el || !t) return;
    const place = () => {
      const b = el.querySelectorAll<HTMLButtonElement>(":scope > button")[index];
      if (!b) { t.style.opacity = "0"; return; }
      if (first.current) t.style.transition = "none";
      t.style.opacity = "1";
      t.style.width = `${b.offsetWidth}px`;
      t.style.height = `${b.offsetHeight}px`;
      t.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
      if (first.current) { void t.offsetWidth; t.style.transition = ""; first.current = false; }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [index, options.length]);

  return (
    <div className="seg has-thumb" ref={host}>
      <span className="seg-thumb" ref={thumb} aria-hidden="true" />
      {options.map((o) => (
        <button key={String(o.value)} type="button" className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ColorInput({ value, onChange }: { value: [number, number, number]; onChange: (v: [number, number, number]) => void }) {
  const hex = "#" + value.map((c) => c.toString(16).padStart(2, "0")).join("");
  return (
    <label className="color">
      <input type="color" value={hex} onChange={(e) => onChange(hexToRgb(e.target.value))} />
      <span style={{ background: hex }} />
      <code>{hex}</code>
    </label>
  );
}

export function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const rgbCss = (c: [number, number, number]) => `rgb(${c[0]},${c[1]},${c[2]})`;
