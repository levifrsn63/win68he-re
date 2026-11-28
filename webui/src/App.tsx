import { VscChromeClose, VscChromeMaximize, VscChromeMinimize, VscListSelection, VscCloudDownload } from "react-icons/vsc";
import Aurora from "./components/Aurora/Aurora";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard as Device, type DeviceState, type KeyCfg, type LightCfg, type SocdPair, type DksSlot } from "./hid";
import type { ScriptSource } from "./script/compiler";
import Performance from "./pages/Performance";
import Keymap from "./pages/Keymap";
import Lighting from "./pages/Lighting";
import DevicePage from "./pages/Device";
import Macros from "./pages/Macros";
import Cfg from "./pages/Cfg";
import Scripts from "./pages/Scripts";
import Flash from "./pages/Flash";
import { writeProfile, type Profile } from "./profiles";
import { demoKeyboard } from "./demo";
import { Segmented } from "./components/controls";
import Board, { type Pose } from "./components/Board";
import { setLive } from "./live";
import { hidAvailable, isDesktop } from "./transport";

const DEMO = new URLSearchParams(location.search).has("demo");
const SECTIONS = ["Performance", "Keymap", "Lighting", "Macros", "cfg", "Scripts", "Device"] as const;
type Section = (typeof SECTIONS)[number];
type Route = "configure" | "firmware";

/** Camera angle per tab: low and sideways to show travel, top-down to read legends, low and front for light. */
const POSES: Record<Section, Pose> = {
  Performance: { yaw: 0.34, pitch: -0.3 },
  Keymap: { yaw: 0, pitch: 0.4 },
  Lighting: { yaw: -0.22, pitch: -0.16 },
  Scripts: { yaw: 0.16, pitch: 0.1 },
  Macros: { yaw: 0.1, pitch: 0.05 },
  cfg: { yaw: 0.05, pitch: 0.08 },
  Device: { yaw: -0.45, pitch: -0.1 },
};



export const DOCS_URL = import.meta.env.DEV ? "http://localhost:3000/documentation/" : "/documentation/";

const routeOf = (): Route => (/^\/(flash|firmware)\/?$/.test(location.pathname) ? "firmware" : "configure");
const sectionOf = (): Section => {
  const h = decodeURIComponent(location.hash.slice(1));
  return (SECTIONS as readonly string[]).includes(h) ? (h as Section) : "Performance";
};

export type { Live } from "./live";

export interface Api {
  st: DeviceState;
  travelMm: number;
  setTravelMm: (v: number) => void;
  setKeys: (indices: number[], patch: Partial<KeyCfg>) => void;
  setKeymap: (layer: number, key: number, code: number) => void;
  setLight: (patch: Partial<LightCfg>) => void;
  applyLightingPreset: (patch: Partial<LightCfg>, colors?: DeviceState["colors"]) => void;
  setColors: (indices: number[], rgb: [number, number, number]) => void;
  setSocd: (pairs: SocdPair[]) => void;
  setNkro: (on: boolean) => void;
  dev: Device;
  reload: () => Promise<DeviceState>;
  rememberScripts: (scripts: ScriptSource[]) => void;
  applyProfile: (profile: Profile) => Promise<void>;
  setDks: (n: number, slot: DksSlot) => void;
  switchProfile: (n: number) => Promise<void>;
  busy: boolean;
}

type SaveState = "idle" | "pending" | "saved" | "error";

// The desktop layout applies inside the desktop app, or in a browser with ?desk for previewing it.
const deskMode = isDesktop || (typeof location !== "undefined" && new URLSearchParams(location.search).has("desk"));
if (deskMode && typeof document !== "undefined") document.documentElement.classList.add("desk");

export default function App() {
  const [dev, setDev] = useState<Device | null>(null);
  const [st, setSt] = useState<DeviceState | null>(null);
  const [route, setRoute] = useState<Route>(routeOf);
  const [section, setSection] = useState<Section>(sectionOf);
  const [busy, setBusy] = useState(false);          // profile restore or flashing
  const [save, setSave] = useState<SaveState>("idle");
  const [err, setErr] = useState("");
  const [travelMm, setTravelMmState] = useState(() => Number(localStorage.getItem("travelMm") ?? 3.4));
  const restoring = useRef(false);
  const connected = useRef<Device | null>(null);
  const saveTimer = useRef(0);
  const pending = useRef(new Map<string, (d: Device) => Promise<void>>());   // latest write per kind
  const flushing = useRef(false);

  const go = (next: Route, nextSection = section) => {
    if (busy) return;
    const url = new URL(location.href);
    url.pathname = next === "firmware" ? "/firmware" : "/configure";
    url.hash = next === "configure" ? nextSection : "";
    if (url.href !== location.href) history.pushState(null, "", url);
    setRoute(next);
    setSection(nextSection);
  };

  useEffect(() => {
    const sync = () => { if (!busy) { setRoute(routeOf()); setSection(sectionOf()); } };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [busy]);

  const attach = useCallback(async (d: Device | null) => {
    if (!d) return;
    d.onDisconnect = () => {
      if (connected.current !== d) return;
      connected.current = null;
      clearTimeout(saveTimer.current);
      pending.current.clear();
      setDev(null); setSt(null); setLive(null); setSave("idle");
    };
    try {
      setSt(await d.readAll());
      connected.current = d;
      setDev(d);
      setErr("");
    } catch (e) { setErr(String(e)); }
  }, []);

  useEffect(() => {
    if (DEMO) { attach(demoKeyboard()); return; }
    if (!(hidAvailable())) return;
    Device.reconnect().then(attach).catch((e) => setErr(String(e)));
  }, [attach]);

  // live travel, plus a lighting re-read so changes made on the keyboard (Fn shortcuts) show up here
  useEffect(() => {
    if (!dev) return;
    let stop = false;
    (async () => {
      for (let n = 0; !stop; n++) {
        if (!restoring.current) {
          try {
            setLive(await dev.travel());
            if (n % 30 === 0 && !pending.current.has("light") && !flushing.current) {
              const light = await dev.readLight();
              setSt((s) => (s && JSON.stringify(s.light) !== JSON.stringify(light) ? { ...s, light } : s));
            }
          } catch { /* transient */ }
        }
        await new Promise((r) => setTimeout(r, 33));
      }
    })();
    return () => { stop = true; };
  }, [dev]);

  const scheduleSave = useCallback(() => {
    if (!dev) return;
    setSave("pending");
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      if (connected.current !== dev || restoring.current) return;
      try { await dev.save(); setSave("saved"); } catch { setSave("error"); }
    }, 1200);
  }, [dev]);

  const write = useCallback((kind: string, fn: (d: Device) => Promise<void>) => {
    if (!dev || restoring.current) return;
    pending.current.set(kind, fn);
    if (flushing.current) return;
    flushing.current = true;
    (async () => {
      while (connected.current === dev && pending.current.size) {
        const [k, f] = pending.current.entries().next().value as [string, (d: Device) => Promise<void>];
        pending.current.delete(k);
        try { await f(dev); } catch (e) { setErr(String(e)); }
      }
      flushing.current = false;
      scheduleSave();
    })();
  }, [dev, scheduleSave]);

  const connect = async () => {
    setErr("");
    try { await attach(await Device.pick()); } catch (e) { setErr(String(e)); }
  };

  const status = dev && st
    ? <span className="status"><span className="dot" /><b>{DEMO ? "Demo" : "Connected"}</b> v{st.info.fw}</span>
    : <span className="status"><span className="dot off" />Not connected</span>;

  const shell = (body: React.ReactNode) => (
    <Shell route={route} go={go} busy={busy}
      right={<><span className={`save ${save}`}>{save === "pending" ? "Saving…" : save === "error" ? "Save failed" : save === "saved" ? "Saved" : ""}</span>{status}</>}>
      {body}
      {err && <p role="alert" className="err">{err}</p>}
    </Shell>
  );

  if (route === "firmware")
    return shell(<Flash keyboard={dev} demo={DEMO} onBusy={setBusy} connect={connect} error={err} />);

  if (!dev || !st) {
    const supported = hidAvailable();
    return shell(
      <div className="connect-hero">
        <div className="connect-bg" aria-hidden="true"><Aurora colorStops={["#1b2a5c", "#6d8dff", "#2b1f5c"]} amplitude={0.9} blend={0.55} speed={0.6} /></div>
        <div className="connect-card">
          <h2>Connect your keyboard</h2>
          <p>{supported ? "Plug in your WIN68 HE to start." : "Open this page in desktop Chrome or Edge."}</p>
          <div className="btnrow">
            <button className="btn primary big" disabled={!supported} onClick={connect}>Connect</button>
            <button className="btn big" onClick={() => go("firmware")}>Firmware</button>
          </div>
          <a className="link" href="/configure?demo">Try the demo</a>
        </div>
      </div>,
    );
  }

  const api: Api = {
    st, dev, travelMm, busy,
    setTravelMm: (v) => { localStorage.setItem("travelMm", String(v)); setTravelMmState(v); },
    setKeys: (indices, patch) => {
      const keys = st.keys.map((k, i) => (indices.includes(i) ? { ...k, ...patch } : k));
      setSt({ ...st, keys });
      write(`keys:${indices.join(",")}`, (d) => d.writeKeys(keys, indices));
    },
    setKeymap: (layer, key, code) => {
      setSt((cur) => cur && ({ ...cur, keymap: cur.keymap.map((row, l) => (l === layer ? row.map((c, i) => (i === key ? code : c)) : row)) }));
      write(`map:${layer}:${key}`, (d) => d.writeKeymap(layer, key, code));
    },
    setLight: (patch) => {
      const light = { ...st.light, ...patch };
      setSt({ ...st, light });
      write("light", (d) => d.writeLight(light));
    },
    applyLightingPreset: (patch, colors) => {
      const light = { ...st.light, ...patch };
      setSt((cur) => cur && ({ ...cur, light, colors: colors ?? cur.colors }));
      if (colors) write("preset-colors", (d) => d.writeAllColors(colors));
      write("light", (d) => d.writeLight(light));
    },
    setColors: (indices, rgb) => {
      const colors = st.colors.map((c, i) => (indices.includes(i) ? rgb : c));
      setSt({ ...st, colors });
      write(`colors:${indices.join(",")}`, (d) => d.writeColors(colors, indices));
    },
    setSocd: (pairs) => { setSt({ ...st, socd: pairs }); write("socd", (d) => d.writeSocd(pairs)); },
    setNkro: (on) => { setSt({ ...st, nkro: on }); write("nkro", (d) => d.writeNkro(on)); },
    setDks: (n, slot) => {
      setSt({ ...st, dks: st.dks.map((s, i) => (i === n ? slot : s)) });
      write(`dks:${n}`, (d) => d.writeDks(n, slot));
    },
    switchProfile: async (n) => {
      if (restoring.current) return;
      while (flushing.current) await new Promise((r) => setTimeout(r, 30));
      clearTimeout(saveTimer.current);
      restoring.current = true;
      setBusy(true);
      try {
        await dev.save();
        await dev.switchProfile(n);
        setSt(await dev.readAll());
        setSave("saved");
      } catch (e) { setErr(String((e as Error).message ?? e)); }
      finally { restoring.current = false; setBusy(false); }
    },
    reload: async () => { const cur = await dev.readAll(); setSt(cur); return cur; },
    rememberScripts: (scripts) => setSt((cur) => cur && ({ ...cur, scripts })),
    applyProfile: async (profile) => {
      if (connected.current !== dev || restoring.current || flushing.current)
        throw new Error("Wait for the current keyboard operation to finish and try again.");
      clearTimeout(saveTimer.current);
      restoring.current = true;
      setBusy(true);
      setSave("pending");
      try {
        await writeProfile(dev, profile, st.info.proto);
        if (connected.current !== dev) throw new Error("Keyboard disconnected during restore.");
        setSt(await dev.readAll());
        localStorage.setItem("travelMm", String(profile.travelMm));
        setTravelMmState(profile.travelMm);
        setSave("saved");
      } catch (e) {
        const cur = connected.current === dev ? await dev.readAll().catch(() => null) : null;
        if (cur) setSt(cur);
        setSave("error");
        throw new Error(String(e) + " The restore may be incomplete. Reconnect and apply the profile again.");
      } finally {
        restoring.current = false;
        setBusy(false);
      }
    },
  };

  return shell(
    <>
      <div className="workspace-head">
        <Segmented options={SECTIONS.map((s) => ({ value: s, label: s }))} value={section} onChange={(s) => go("configure", s)} />
        {st.profile && (
          <div className="profiles" title="Profile · Fn + Q W E R on the keyboard">
            <Segmented options={Array.from({ length: st.profile.count }, (_, n) => ({ value: n, label: `${n + 1}` }))}
              value={st.profile.index} onChange={(n) => { if (!busy) void api.switchProfile(n); }} />
          </div>
        )}
      </div>
      <div className="workspace">
        <Board light={st.light} colors={st.colors} pose={POSES[section]} />
        <div className="tab-body" key={section}>
          {section === "Performance" && <Performance api={api} />}
          {section === "Keymap" && <Keymap api={api} />}
          {section === "Lighting" && <Lighting api={api} />}
          {section === "Scripts" && <Scripts api={api} />}
          {section === "Macros" && <Macros api={api} />}
          {section === "cfg" && <Cfg api={api} />}
          {section === "Device" && <DevicePage api={api} />}
        </div>
      </div>
    </>,
  );
}

export function Mark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 1l2.2 6.6L21 5l-3.9 5.8L23 12l-5.9 1.2L21 19l-6.8-2.6L12 23l-2.2-6.6L3 19l3.9-5.8L1 12l5.9-1.2L3 5l6.8 2.6z" />
    </svg>
  );
}

export function Nav({ links, right }: { links: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="nav">
      <a className="brand" href="/home"><Mark />WIN68 HE</a>
      <nav className="nav-links">{links}</nav>
      <div className="spacer" />
      {right}
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <span>Open firmware for the AULA WIN68 HE</span>
      <div className="spacer" />
      <a href={DOCS_URL}>Docs</a>
      <a href="https://github.com/levifrsn63/win68he-re">GitHub</a>
    </footer>
  );
}

/** Custom window bar, only inside the desktop app: drag area and our own minimise, maximise, close. */
function DesktopBar({ children }: { children?: React.ReactNode }) {
  const send = (action: string) => {
    const wv = (globalThis as unknown as { chrome?: { webview?: { postMessage(m: string): void } } }).chrome?.webview;
    wv?.postMessage(JSON.stringify({ cmd: "win", action }));
  };
  return (
    <div className="desktop-bar">
      <div className="drag" onMouseDown={(e) => { if (e.button === 0) send("drag"); }} onDoubleClick={() => send("max")}>{children}</div>
      <button aria-label="Minimise" onClick={() => send("min")}><VscChromeMinimize /></button>
      <button aria-label="Maximise" onClick={() => send("max")}><VscChromeMaximize /></button>
      <button aria-label="Close" className="close" onClick={() => send("close")}><VscChromeClose /></button>
    </div>
  );
}

function DeskShell({ children, right, route, go, busy }: {
  children: React.ReactNode; right?: React.ReactNode; route: Route; go: (r: Route) => void; busy: boolean;
}) {
  const item = (r: Route, icon: React.ReactNode, label: string) => (
    <button className={`side-item ${route === r ? "on" : ""}`} disabled={busy} onClick={() => go(r)} title={label}>
      {icon}<span>{label}</span>
    </button>
  );
  return (
    <div className="desk-app">
      <div className="desk-top">
        <DesktopBar>
          <span className="desk-title">WIN68 HE</span>
          <div className="desk-status">{right}</div>
        </DesktopBar>
      </div>
      <div className="desk-body">
        <aside className="desk-side">
          {item("configure", <VscListSelection />, "Keyboard")}
          {item("firmware", <VscCloudDownload />, "Firmware")}
        </aside>
        <main className="desk-main">{children}</main>
      </div>
    </div>
  );
}

function Shell({ children, right, route, go, busy }: {
  children: React.ReactNode; right?: React.ReactNode; route: Route; go: (r: Route) => void; busy: boolean;
}) {
  if (deskMode) return <DeskShell children={children} right={right} route={route} go={go} busy={busy} />;
  return (
    <div className="app">
      {isDesktop && <DesktopBar />}
      <Nav right={right} links={<>
        <a href="/home">Home</a>
        <button className={route === "configure" ? "on" : ""} disabled={busy} onClick={() => go("configure")}>Configure</button>
        <button className={route === "firmware" ? "on" : ""} disabled={busy} onClick={() => go("firmware")}>Firmware</button>
        <a href={DOCS_URL}>Docs</a>
      </>} />
      <main>{children}</main>
      <Footer />
    </div>
  );
}
