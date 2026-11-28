import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import Keyboard, { KEYS } from "../components/Keyboard";
import { keyIndex } from "../script/keynames";
import { DOCS_URL, Footer, Mark, Nav } from "../App";
import { Segmented } from "../components/controls";

const Keyboard3D = lazy(() => import("../components/Keyboard3D"));

const CODE_NAMES: Record<string, string> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Escape: "esc", Space: "space",
  ShiftLeft: "shift", ShiftRight: "rshift", BracketLeft: "lbracket", BracketRight: "rbracket", Backquote: "grave",
};
const WORD = ["w", "i", "n", "6", "8", "h", "e"].map(keyIndex).filter((i) => i !== undefined) as number[];
const EFFECTS = ["Wave", "Reactive", "Ripple"] as const;
type Effect = (typeof EFFECTS)[number];

const STATS = [["8 kHz", "polling"], ["0.02 mm", "resolution"], ["68", "RGB keys"], ["16", "scripts on board"]];

const FAQ = [
  ["Do I need to open the keyboard?", "No. It installs over USB through the keyboard's own bootloader, which can't be overwritten."],
  ["Can I go back to stock?", "Yes. Hold S + G + C while plugging in and flash the AULA image from the Firmware page."],
  ["Which browsers work?", "Desktop Chrome or Edge. Settings live on the keyboard, so every computer just sees a keyboard."],
];

/* ---------- hero board ---------- */
function HeroBoard() {
  const pressedAt = useRef(new Float64Array(KEYS.length).fill(-Infinity));
  const held = useRef(new Set<number>());
  const last = useRef<{ i: number; t: number } | null>(null);
  const lastInput = useRef(-Infinity);
  const [effect, setEffect] = useState<Effect>("Wave");
  const [flat, setFlat] = useState(false);

  const strike = useCallback((i: number, user: boolean) => {
    const t = performance.now();
    pressedAt.current[i] = t;
    last.current = { i, t };
    if (user) lastInput.current = t;
  }, []);

  useEffect(() => {
    const index = (code: string) => keyIndex(CODE_NAMES[code] ?? code.replace(/^(Key|Digit)/, ""));
    const down = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const i = index(e.code);
      if (i !== undefined) { held.current.add(i); strike(i, true); }
    };
    const up = (e: KeyboardEvent) => { const i = index(e.code); if (i !== undefined) held.current.delete(i); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    let n = 0;
    const demo = window.setInterval(() => {
      if (performance.now() - lastInput.current > 2500 && !document.hidden) strike(WORD[n++ % WORD.length], false);
    }, 420);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); clearInterval(demo); };
  }, [strike]);

  const fill = (i: number) => (held.current.has(i) ? 1 : Math.max(0, 1 - (performance.now() - pressedAt.current[i]) / 140));
  const color = (i: number) => {
    const k = KEYS[i], now = performance.now();
    const flash = Math.max(0, 1 - (now - pressedAt.current[i]) / 500);
    if (effect === "Reactive") return `hsl(205, 95%, ${6 + 62 * flash}%)`;
    if (effect === "Ripple") {
      const p = last.current;
      if (!p) return "hsl(250, 80%, 8%)";
      const o = KEYS[p.i], age = now - p.t;
      const d = Math.hypot(k.x - o.x, (k.y - o.y) * 1.3);
      const ring = Math.max(0, 1 - Math.abs(d - age * 0.014) / 2) * Math.max(0, 1 - age / 1300);
      return `hsl(${250 - 40 * ring}, 90%, ${8 + 55 * Math.max(ring, flash)}%)`;
    }
    return `hsl(${(k.x * 22 + k.y * 14 - now / 18) % 360}, 90%, ${42 + 30 * flash}%)`;
  };
  const props = { fill, color, active: (i: number) => fill(i) > 0.3, onKey: (i: number) => strike(i, true) };

  return (
    <div className="hero-board">
      <div className="stage">
        {flat ? <Keyboard {...props} /> : (
          <Suspense fallback={<Keyboard {...props} />}>
            <Keyboard3D {...props} onUnavailable={() => setFlat(true)} />
          </Suspense>
        )}
      </div>
      <div className="hero-board-bar">
        <Segmented options={EFFECTS.map((e) => ({ value: e, label: e }))} value={effect} onChange={setEffect} />
        <span className="muted">Type to play</span>
      </div>
    </div>
  );
}

/* ---------- rapid trigger graph ---------- */
function TravelGraph() {
  const W = 560, H = 220, ACT = 0.45, SENS = 0.08;
  const [path, setPath] = useState({ line: "", marks: [] as { x: number; down: boolean }[] });
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const t0 = performance.now() / 1000;
      const pts: [number, number][] = [];
      const marks: { x: number; down: boolean }[] = [];
      let down = false, ext = 0;
      for (let x = 0; x <= W; x += 3) {
        const t = t0 + x / 140;
        // a finger fluttering mid-travel: never returning to the top
        const d = 0.62 + 0.22 * Math.sin(t * 5.2) + 0.08 * Math.sin(t * 13.1);
        if (!down && d >= ACT && (ext === 0 || d - ext >= SENS)) { down = true; ext = d; marks.push({ x, down }); }
        else if (down && d > ext) ext = d;
        else if (down && ext - d >= SENS) { down = false; ext = d; marks.push({ x, down }); }
        else if (!down && d < ext) ext = d;
        pts.push([x, 20 + d * (H - 40)]);
      }
      setPath({ line: "M" + pts.map((p) => p.join(",")).join(" L"), marks });
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  const actY = 20 + ACT * (H - 40);
  return (
    <svg className="graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Key depth over time with rapid trigger">
      <line x1="0" x2={W} y1="20" y2="20" className="g-axis" />
      <line x1="0" x2={W} y1={H - 20} y2={H - 20} className="g-axis" />
      <line x1="0" x2={W} y1={actY} y2={actY} className="g-act" />
      <text x="6" y={actY - 6} className="g-label">actuation</text>
      <text x="6" y="14" className="g-label">top</text>
      <text x="6" y={H - 6} className="g-label">bottom</text>
      <path d={path.line} className="g-line" />
      {path.marks.map((m, i) => (
        <g key={i} transform={`translate(${m.x},0)`}>
          <line y1="20" y2={H - 20} className={m.down ? "g-down" : "g-up"} />
        </g>
      ))}
    </svg>
  );
}

/* ---------- script demo ---------- */
const MODE_COLORS = ["#30d158", "#ff8a00", "#ff3b30"];
function ScriptDemo() {
  const [mode, setMode] = useState(0);
  const [out, setOut] = useState("");
  useEffect(() => {
    let step = 0;
    const id = setInterval(() => {
      step++;
      if (step % 4 === 0) setMode((m) => (m + 1) % 3);
      setOut((o) => (o + "j").slice(-24));
    }, 380);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="script-demo">
      <pre className="demo-code">
        <span className="tk-kw">global</span> mode{"\n\n"}
        <span className="tk-kw">on press</span> {"{"}{"\n"}
        {"  "}mode = (mode + <span className="tk-num">1</span>) % <span className="tk-num">3</span>{"\n"}
        {"  "}<span className="tk-kw">led</span> esc <span className="tk-val">{["green", "orange", "red"][mode]}</span>{"\n"}
        {"}"}
      </pre>
      <div className="demo-side">
        <div className="demo-key" style={{ boxShadow: `0 6px 30px -4px ${MODE_COLORS[mode]}`, borderColor: MODE_COLORS[mode] }}>Esc</div>
        <span className="label">mode {mode}</span>
        <code className="demo-out">{out}</code>
      </div>
    </div>
  );
}

export default function Home() {
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }), { rootMargin: "0px 0px -12% 0px" });
    document.querySelectorAll("[data-reveal]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return (
    <div className="app landing">
      <Nav links={<>
        <a href="#rapid">Rapid trigger</a>
        <a href="#scripts">Scripts</a>
        <a href="#install">Install</a>
        <a href={DOCS_URL}>Docs</a>
      </>} right={<a className="btn primary" href="/configure">Open configurator</a>} />
      <main>
        <section className="hero">
          <span className="pill"><span className="dot" />Open firmware for the AULA WIN68 HE</span>
          <h1>Every key,<br /><span>exactly how you want it.</span></h1>
          <div className="btnrow">
            <a className="btn primary big" href="/configure">Open configurator</a>
            <a className="btn big" href="/configure?demo">Try the demo</a>
          </div>
        </section>

        <HeroBoard />

        <section className="stats" data-reveal>
          {STATS.map(([v, l]) => <div key={l}><b>{v}</b><span>{l}</span></div>)}
        </section>

        <section className="show" id="rapid" data-reveal>
          <div className="show-text">
            <span className="label">Rapid trigger</span>
            <h2>Reset the moment<br />you lift.</h2>
            <p>Keys re-trigger on direction, not a fixed point. Set it per key, down to 0.02 mm.</p>
          </div>
          <div className="show-visual"><TravelGraph /></div>
        </section>

        <section className="show flip" id="scripts" data-reveal>
          <div className="show-text">
            <span className="label">Scripts</span>
            <h2>Program any key.<br /><span>Light it up.</span></h2>
            <p>Macros, toggles and modes that run on the keyboard. DuckyScript works too.</p>
            <a className="link" href={DOCS_URL + "scripting"}>Scripting guide →</a>
          </div>
          <div className="show-visual"><ScriptDemo /></div>
        </section>

        <section className="section" id="install" data-reveal>
          <span className="label">Install</span>
          <h2>Three steps. <span>No drivers.</span></h2>
          <ol className="steps-line">
            <li><span className="num">01</span>Hold <b>S + G + C</b> and plug in</li>
            <li><span className="num">02</span>Flash from <a href="/firmware">Firmware</a></li>
            <li><span className="num">03</span>Tune it in <a href="/configure">Configure</a></li>
          </ol>
        </section>

        <section className="section" id="faq" data-reveal>
          <div className="faq">
            {FAQ.map(([q, a], i) => (
              <details key={q} open={i === 0}><summary>{q}</summary><p>{a}</p></details>
            ))}
          </div>
        </section>

        <section className="cta" data-reveal>
          <Mark />
          <h2>Ready when you are.</h2>
          <a className="btn primary big" href="/configure">Open configurator</a>
        </section>
      </main>
      <Footer />
    </div>
  );
}
