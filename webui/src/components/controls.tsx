import type { ReactNode } from "react";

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
  return (
    <div className="seg">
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
