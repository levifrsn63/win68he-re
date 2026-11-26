import { useCallback, useEffect, useRef, useState } from "react";

import { Keyboard as Device, type DeviceState, type KeyCfg, type LightCfg, type SocdPair } from "./hid";
import type { ScriptSource } from "./script/compiler";

import Performance from "./pages/Performance";

import Keymap from "./pages/Keymap";

import Lighting from "./pages/Lighting";

import DevicePage from "./pages/Device";
import Scripts from "./pages/Scripts";
import Flash from "./pages/Flash";
import Community from "./pages/Community";
import Profiles from "./pages/Profiles";
import { makeProfile, writeProfile, type Profile } from "./profiles";

import { demoKeyboard } from "./demo";
import { FONTS, applyFont, currentFont } from "./fonts";



const DEMO = new URLSearchParams(location.search).has("demo");



const TABS = ["Performance", "Keymap", "Lighting", "Scripts", "Device", "Profiles", "Flash", "Community"] as const;

type Tab = (typeof TABS)[number];

function routeTab(): Tab {
  const path = location.pathname.replace(/\/$/, "");
  if (path === "/flash") return "Flash";
  if (path === "/community" || location.hash === "#community") return "Community";
  if (location.hash === "#profiles") return "Profiles";
  return "Performance";
}




const WORKSPACE_TITLES = {
  Performance: ["Performance", "Adjust how each key actuates and resets."],
  Keymap: ["Keymap", "Assign key actions to the base and Fn layers."],
  Lighting: ["Lighting", "Set the effect, color, and brightness of your board."],
  Scripts: ["Scripts", "Write, preview, and save on-keyboard actions."],
  Device: ["Device", "Firmware, calibration, and USB settings."],
} as const;

export interface Live { travel: number[]; down: boolean[] }



export interface Api {

  st: DeviceState;

  live: Live | null;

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

}



type SaveState = "idle" | "pending" | "saved" | "error";



export default function App() {

  const [dev, setDev] = useState<Device | null>(null);

  const [st, setSt] = useState<DeviceState | null>(null);

  const [live, setLive] = useState<Live | null>(null);

  const [tab, setTab] = useState<Tab>(routeTab);
  const [stagedProfile, setStagedProfile] = useState<Profile | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const restoring = useRef(false);
  const connected = useRef<Device | null>(null);
  const navigate = (next: Tab) => {
    const url = new URL(location.href);
    url.pathname = next === "Flash" ? "/flash" : next === "Community" ? "/community" : "/configure";
    url.hash = next === "Profiles" ? "profiles" : "";
    if (url.href !== location.href) history.pushState(null, "", url);
    setTab(next);
  };
  const [flashing, setFlashing] = useState(false);

  useEffect(() => {
    const sync = () => {
      if (flashing || profileBusy) {
        history.pushState(null, "", flashing ? "/flash" : "/configure#profiles");
        return;
      }
      setTab(routeTab());
    };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [flashing, profileBusy]);

  const [save, setSave] = useState<SaveState>("idle");

  const [err, setErr] = useState("");

  const [travelMm, setTravelMmState] = useState(() => Number(localStorage.getItem("travelMm") ?? 3.5));

  const saveTimer = useRef<number>(0);

  // Latest pending write per kind; slider drags collapse into one transfer at a time.

  const pending = useRef(new Map<string, (d: Device) => Promise<void>>());

  const flushing = useRef(false);



  const attach = useCallback(async (d: Device | null) => {

    if (!d) return;

    d.onDisconnect = () => {
      if (connected.current !== d) return;
      connected.current = null;
      clearTimeout(saveTimer.current);
      pending.current.clear();
      setDev(null); setSt(null); setLive(null);
      setSave("idle");
    };

    try {

      setSt(await d.readAll());

      connected.current = d;
      setDev(d);

      setErr("");

    } catch (e) {

      setErr(String(e));

    }

  }, []);



  useEffect(() => {

    if (DEMO) { attach(demoKeyboard()); return; }

    if (!("hid" in navigator)) return;

    Device.reconnect().then(attach).catch((error) => setErr(String(error)));

  }, [attach]);



  // live travel, plus a light re-read so changes made on the keyboard (Fn shortcuts) show up here

  useEffect(() => {

    if (!dev) return;

    let stop = false;

    const tick = async () => {

      for (let n = 0; !stop; n++) {
        if (restoring.current) {
          await new Promise((resolve) => setTimeout(resolve, 33));
          continue;
        }

        try {

          setLive(await dev.travel());

          if (n % 30 === 0 && !pending.current.has("light") && !flushing.current) {

            const light = await dev.readLight();

            setSt((s) => (s && JSON.stringify(s.light) !== JSON.stringify(light) ? { ...s, light } : s));

          }

        } catch { /* transient */ }

        await new Promise((r) => setTimeout(r, 33));

      }

    };

    tick();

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

    if (!dev) return;

    if (restoring.current) return;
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



  const supported = "hid" in navigator;
  const connect = async () => {
    setErr("");
    try { await attach(await Device.pick()); }
    catch (error) { setErr(String(error)); }
  };
  const tabs = <nav className="tabs" aria-label="Configurator">
    {(tab === "Flash" ? ["Flash", "Performance", "Community"] as const
      : dev && st ? TABS : ["Performance", "Profiles", "Flash", "Community"] as const).map((item) =>
      <button key={item} disabled={flashing || profileBusy} className={item === tab ? "on" : ""}
        aria-current={item === tab ? "page" : undefined}
        onClick={() => navigate(item)}>{item === "Performance" && tab === "Flash" ? "Configurator" : !dev && item === "Performance" ? "Connect" : item}</button>)}
  </nav>;
  const status = dev && st ? <div className="shell-status">
    <span className={`save ${save}`}>{save === "pending" ? "Saving…" : save === "error" ? "Save failed" : save === "saved" ? "Saved" : ""}</span>
    <span className="status"><span className="dot" />{DEMO ? "Demo" : "Connected"}<span className="muted"> · v{st.info.fw}</span></span>
  </div> : null;

  if (tab === "Flash") return <Shell tabs={tabs} right={status}>
    <Flash keyboard={dev} demo={DEMO} onBusy={setFlashing} connect={connect} error={err} />
  </Shell>;

  if (tab === "Community") return <Shell tabs={tabs} right={status}>
    <Community onProfile={(profile) => { setStagedProfile(profile); navigate("Profiles"); }} />
  </Shell>;

  if (tab === "Profiles") return <Shell tabs={tabs} right={status}>
    <Profiles current={st ? makeProfile(st, travelMm) : null} staged={stagedProfile}
      stage={setStagedProfile} busy={profileBusy} apply={async (profile) => {
        if (!dev || !st || connected.current !== dev || restoring.current || flushing.current)
          throw new Error("Wait for the current keyboard operation to finish and try again.");
        clearTimeout(saveTimer.current);
        restoring.current = true;
        setProfileBusy(true);
        setSave("pending");
        try {
          await writeProfile(dev, profile, st.info.proto);
          if (connected.current !== dev) throw new Error("Keyboard disconnected during restore.");
          setSt(await dev.readAll());
          localStorage.setItem("travelMm", String(profile.travelMm));
          setTravelMmState(profile.travelMm);
          setSave("saved");
        } catch (error) {
          if (connected.current === dev) {
            const current = await dev.readAll().catch(() => null);
            if (current && connected.current === dev) setSt(current);
          }
          setSave("error");
          throw new Error(String(error) + " The restore may be incomplete. Reconnect and apply the profile again.");
        } finally {
          restoring.current = false;
          setProfileBusy(false);
        }
      }} />
  </Shell>;

  if (!dev || !st) return <Shell tabs={tabs}>
    <div className="page narrow connect-page">
      <div className="section-heading"><h1>Configurator</h1><p>Connect a WIN68 HE running Mirage firmware.</p></div>
      <div className="btnrow">
        <button className="btn primary" disabled={!supported} onClick={connect}>Connect keyboard</button>
        <button className="btn" onClick={() => navigate("Flash")}>Flash</button>
      </div>
      {!supported && <p>Open this page in desktop Chrome or Edge for USB access.</p>}
    </div>
    {err && <p role="alert" className="err">{err}</p>}
  </Shell>;

  const api: Api = {

    st, live, dev, travelMm,

    setTravelMm: (v) => { localStorage.setItem("travelMm", String(v)); setTravelMmState(v); },

    setKeys: (indices, patch) => {

      const keys = st.keys.map((k, i) => (indices.includes(i) ? { ...k, ...patch } : k));

      setSt({ ...st, keys });

      write(`keys:${indices.join(",")}`, (d) => d.writeKeys(keys, indices));

    },

    setKeymap: (layer, key, code) => {

      setSt((current) => current && ({
        ...current,
        keymap: current.keymap.map((row, l) => l === layer ? row.map((c, i) => i === key ? code : c) : row),
      }));

      write(`map:${layer}:${key}`, (d) => d.writeKeymap(layer, key, code));

    },

    setLight: (patch) => {

      const light = { ...st.light, ...patch };

      setSt({ ...st, light });

      write("light", (d) => d.writeLight(light));

    },

    applyLightingPreset: (patch, colors) => {
      const light = { ...st.light, ...patch };
      setSt((current) => current && ({ ...current, light, colors: colors ?? current.colors }));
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

    reload: async () => { const current = await dev.readAll(); setSt(current); return current; },

    rememberScripts: (scripts) => setSt((current) => current && ({ ...current, scripts })),

  };



  return (

    <Shell

      right={status}
      tabs={tabs}

    >

      <div className="device-workspace">
      <div className="workspace-heading">
        <h1>{WORKSPACE_TITLES[tab][0]}</h1>
        <p>{WORKSPACE_TITLES[tab][1]}</p>
      </div>
      {tab === "Performance" && <Performance api={api} />}

      {tab === "Keymap" && <Keymap api={api} />}

      {tab === "Lighting" && <Lighting api={api} />}

      {tab === "Scripts" && <Scripts api={api} />}
      {tab === "Device" && <DevicePage api={api} />}
      </div>

      {err && <p className="err">{err}</p>}

    </Shell>

  );

}



function Shell({ children, right, tabs }: { children: React.ReactNode; right?: React.ReactNode; tabs?: React.ReactNode }) {

  return (

    <div className="app">

      <header>

        <a className="brand" href="/home"><span className="brand-mark" aria-hidden="true" />Mirage<span className="brand-index">68</span></a>

        <a className="docs-link" href={import.meta.env.DEV ? "http://localhost:3000/documentation/" : "/documentation/"}>Docs</a>

        {tabs}

        <div className="spacer" />

        {right}

      </header>

      <main>{children}</main>
      <footer><span>Mirage 68 · WIN68 HE configurator</span><a href="https://github.com/levifrsn63/win68he-re">GitHub</a></footer>

    </div>

  );

}
