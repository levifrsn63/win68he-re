import { useCallback, useEffect, useRef, useState } from "react";
import AnimatedContent from "../components/AnimatedContent";
import GlareHover from "../components/GlareHover";
import Keyboard3D from "../components/Keyboard3D";
import SpotlightCard from "../components/SpotlightCard";
import { KEYS } from "../components/Keyboard";
import { keyIndex } from "../script/keynames";

const EFFECTS = ["Aurora", "Ripple", "Reactive"] as const;
type Effect = typeof EFFECTS[number];
const DEMO_KEYS = ["m", "i", "r", "a", "g", "e", "6", "8"].map(keyIndex).filter(i => i !== undefined);
const OTHER_CODES: Record<string, string> = {
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Escape: "esc",
  Space: "space", ShiftLeft: "shift", ShiftRight: "rshift", BracketLeft: "lbracket",
  BracketRight: "rbracket", Backquote: "grave",
};

export default function Home() {
  const docs = import.meta.env.DEV ? "http://localhost:3000/documentation/" : "/documentation/";
  const journey = useRef<HTMLDivElement>(null);
  const progress = useRef(0);
  const reduced = useRef(window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const held = useRef(new Set<number>());
  const pressedAt = useRef(new Float64Array(KEYS.length).fill(-Infinity));
  const latest = useRef<{ index: number; time: number } | null>(null);
  const lastInput = useRef(-Infinity);
  const [effect, setEffect] = useState<Effect>("Aurora");
  const [keyLabel, setKeyLabel] = useState("");
  const [model, setModel] = useState<"loading" | "ready" | "unavailable">("loading");
  const [playing, setPlaying] = useState(!reduced.current);

  const strike = useCallback((i: number, userInput: boolean) => {
    const time = performance.now();
    pressedAt.current[i] = time;
    latest.current = { index: i, time };
    if (userInput) {
      lastInput.current = time;
      setKeyLabel(KEYS[i].label);
    }
  }, []);

  useEffect(() => {
    const scene = journey.current!;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const scroll = () => {
      const distance = Math.max(1, scene.offsetHeight - window.innerHeight);
      const value = Math.max(0, Math.min(1, -scene.getBoundingClientRect().top / distance));
      progress.current = reduced.current ? 0.5 : value;
      scene.style.setProperty("--reveal", String(reduced.current ? 0 : value));
    };
    const onMotion = () => {
      reduced.current = media.matches;
      if (media.matches) setPlaying(false);
      scroll();
    };
    window.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", scroll);
    media.addEventListener("change", onMotion);
    scroll();
    return () => {
      window.removeEventListener("scroll", scroll);
      window.removeEventListener("resize", scroll);
      media.removeEventListener("change", onMotion);
    };
  }, []);

  useEffect(() => {
    const index = (code: string) => keyIndex(OTHER_CODES[code] ?? code.replace(/^(Key|Digit)/, ""));
    const down = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
          (event.target instanceof Element && event.target.closest("input, textarea, select, button, a, [contenteditable]"))) return;
      const i = index(event.code);
      if (i === undefined) return;
      held.current.add(i);
      strike(i, true);
    };
    const up = (event: KeyboardEvent) => {
      const i = index(event.code);
      if (i !== undefined) held.current.delete(i);
    };
    const clear = () => held.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
    };
  }, [strike]);

  useEffect(() => {
    if (!playing || model !== "ready") return;
    let cursor = 0;
    const id = window.setInterval(() => {
      if (!document.hidden && performance.now() - lastInput.current > 2000)
        strike(DEMO_KEYS[cursor++ % DEMO_KEYS.length], false);
    }, 430);
    return () => window.clearInterval(id);
  }, [playing, model, strike]);

  const fill = (i: number) => held.current.has(i) ? 1
    : Math.max(0, 1 - (performance.now() - pressedAt.current[i]) / 120);
  const color = (i: number) => {
    const now = performance.now();
    const key = KEYS[i];
    const age = now - pressedAt.current[i];
    const flash = Math.max(0, 1 - age / 460);
    if (effect === "Reactive") return "hsl(274, 95%, " + (14 + 62 * flash) + "%)";
    if (effect === "Ripple") {
      const pulse = latest.current;
      if (!pulse) return "hsl(231, 86%, 20%)";
      const origin = KEYS[pulse.index];
      const elapsed = now - pulse.time;
      const distance = Math.hypot(key.x - origin.x, (key.y - origin.y) * 1.4);
      const ring = Math.max(0, 1 - Math.abs(distance - elapsed * 0.013) / 2.6) * Math.max(0, 1 - elapsed / 1400);
      return "hsl(" + (228 + 48 * ring) + ", 95%, " + (17 + 60 * Math.max(flash, ring)) + "%)";
    }
    const phase = playing && !reduced.current ? now / 1700 : 0;
    return "hsl(" + (259 + 40 * Math.sin(key.x * 0.28 + phase)) + ", 95%, " + (40 + 44 * flash) + "%)";
  };

  return <div className="home">
    <main>
      <div className="home-journey" ref={journey}>
        <div className="home-frame">
          <nav className="home-nav" aria-label="Main">
            <a className="brand" href="/home"><span className="brand-mark" aria-hidden="true" />Mirage<span className="brand-index">68</span></a>
            <div className="btnrow">
              <a className="btn primary" href="/flash">Flash</a>
              <a className="btn" href={docs}>Docs</a>
            </div>
          </nav>
          <GlareHover className="home-glare" width="100%" height="100%" borderRadius="0" mode="follow"
            glareColor="#d6c6ff" glareOpacity={0.10} glareSize={50} rimGlint={false}>
            <div className="home-visual">
              {model !== "ready" && <img className="home-fallback" src="/mirage-keyboard.webp" width={1500} height={630}
                alt="WIN68 HE keyboard with violet backlighting" />}
              {model !== "unavailable" && <Keyboard3D
                showcase={{ progress: () => progress.current, onReady: () => setModel("ready"), onUnavailable: () => setModel("unavailable") }}
                fill={fill} color={color} active={(i) => fill(i) > 0.3} onKey={(i) => strike(i, true)} />}
            </div>
          </GlareHover>
          <div className="home-wordmark">
            <AnimatedContent trigger="mount" distance={14} blur={5} duration={1.05} ease="power3.out">
              <h1>Mirage<span>68</span></h1>
            </AnimatedContent>
          </div>
          <SpotlightCard className="home-controls" spotlightColor="#ad8dff" intensity={0.16} flare={false} proximity={0}>
            <div className="home-controls-info">
              <strong>WIN68 HE</strong>
              <span>{model === "unavailable" ? "3D preview needs WebGL." : "Type or tap a key to try it."}</span>
            </div>
            <div className="home-effects" aria-label="Preview lighting effects">
              {EFFECTS.map(name => <button key={name} aria-pressed={effect === name} disabled={model === "unavailable"}
                onClick={() => setEffect(name)}>{name}</button>)}
            </div>
            <div className="home-live">
              <span className="home-key-readout" aria-label="Last key pressed">{keyLabel || "—"}</span>
              <button disabled={model === "unavailable"} className="link" onClick={() => setPlaying(value => !value)}>
                {playing ? "Pause demo" : "Play demo"}
              </button>
            </div>
          </SpotlightCard>
          <p className="home-scroll" aria-hidden="true">Scroll to rotate <span>↓</span></p>
        </div>
      </div>
    </main>
    <div className="home-footer"><a href="/community">Community</a></div>
  </div>;
}
