import { useCallback, useEffect, useRef, useState } from "react";

import { Keyboard as Device, type DeviceState, type KeyCfg, type LightCfg, type SocdPair } from "./hid";
import type { ScriptSource } from "./script/compiler";

import Performance from "./pages/Performance";

import Keymap from "./pages/Keymap";

import Lighting from "./pages/Lighting";

import DevicePage from "./pages/Device";
import Scripts from "./pages/Scripts";
import Flash from "./pages/Flash";

import { demoKeyboard } from "./demo";
import { FONTS, applyFont, currentFont } from "./fonts";



const DEMO = new URLSearchParams(location.search).has("demo");



const TABS = ["Performance", "Keymap", "Lighting", "Scripts", "Device", "Flash"] as const;

type Tab = (typeof TABS)[number];



export interface Live { travel: number[]; down: boolean[] }



export interface Api {

  st: DeviceState;

  live: Live | null;

  travelMm: number;

  setTravelMm: (v: number) => void;

  setKeys: (indices: number[], patch: Partial<KeyCfg>) => void;

  setKeymap: (layer: number, key: number, code: number) => void;

  setLight: (patch: Partial<LightCfg>) => void;

  setColors: (indices: number[], rgb: [number, number, number]) => void;

  setSocd: (pairs: SocdPair[]) => void;

  setNkro: (on: boolean) => void;

  dev: Device;

  reload: () => Promise<void>;

  rememberScripts: (scripts: ScriptSource[]) => void;

}



type SaveState = "idle" | "pending" | "saved" | "error";



export default function App() {

  const [dev, setDev] = useState<Device | null>(null);

  const [st, setSt] = useState<DeviceState | null>(null);

  const [live, setLive] = useState<Live | null>(null);

  const [tab, setTab] = useState<Tab>("Performance");
  const [flashing, setFlashing] = useState(false);

  const [save, setSave] = useState<SaveState>("idle");

  const [err, setErr] = useState("");

  const [travelMm, setTravelMmState] = useState(() => Number(localStorage.getItem("travelMm") ?? 3.5));

  const saveTimer = useRef<number>(0);

  // Latest pending write per kind; slider drags collapse into one transfer at a time.

  const pending = useRef(new Map<string, (d: Device) => Promise<void>>());

  const flushing = useRef(false);



  const attach = useCallback(async (d: Device | null) => {

    if (!d) return;

    d.onDisconnect = () => { setDev(null); setSt(null); setLive(null); };

    try {

      setSt(await d.readAll());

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

      try { await dev.save(); setSave("saved"); } catch { setSave("error"); }

    }, 1200);

  }, [dev]);



  const write = useCallback((kind: string, fn: (d: Device) => Promise<void>) => {

    if (!dev) return;

    pending.current.set(kind, fn);

    if (flushing.current) return;

    flushing.current = true;

    (async () => {

      while (pending.current.size) {

        const [k, f] = pending.current.entries().next().value as [string, (d: Device) => Promise<void>];

        pending.current.delete(k);

        try { await f(dev); } catch (e) { setErr(String(e)); }

      }

      flushing.current = false;

      scheduleSave();

    })();

  }, [dev, scheduleSave]);



  const supported = "hid" in navigator;
  const tabs = <nav className="tabs">
    {(dev && st ? TABS : ["Performance", "Flash"] as const).map((item) =>
      <button key={item} disabled={flashing} className={item === tab ? "on" : ""}
        onClick={() => setTab(item)}>{!dev && item === "Performance" ? "Connect" : item}</button>)}
  </nav>;

  if (tab === "Flash") {
    return <Shell tabs={tabs}>
      <Flash keyboard={dev} demo={DEMO} onBusy={setFlashing} />
    </Shell>;
  }



  if (!dev || !st) {

    return (

      <Shell tabs={tabs}>

        <div className="empty">

          <h1 className="hero">WIN68 HE</h1>

          <p className="muted">{supported ? "Connect a WIN68 HE running the custom firmware."
            : "Open this page in desktop Chrome or Edge to connect over USB."}</p>
          <div className="btnrow">
            <button className="btn primary" disabled={!supported}
              onClick={() => Device.pick().then(attach).catch((e) => setErr(String(e)))}>Connect keyboard</button>
            <button className="btn" onClick={() => setTab("Flash")}>Install or restore firmware</button>
          </div>

          {err && <p className="muted">{err}</p>}

        </div>

      </Shell>

    );

  }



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

    setColors: (indices, rgb) => {

      const colors = st.colors.map((c, i) => (indices.includes(i) ? rgb : c));

      setSt({ ...st, colors });

      write(`colors:${indices.join(",")}`, (d) => d.writeColors(colors, indices));

    },

    setSocd: (pairs) => { setSt({ ...st, socd: pairs }); write("socd", (d) => d.writeSocd(pairs)); },

    setNkro: (on) => { setSt({ ...st, nkro: on }); write("nkro", (d) => d.writeNkro(on)); },

    reload: async () => setSt(await dev.readAll()),

    rememberScripts: (scripts) => setSt((current) => current && ({ ...current, scripts })),

  };



  return (

    <Shell

      right={

        <>

          <span className={`save ${save}`}>{save === "pending" ? "Saving…" : save === "error" ? "Save failed" : save === "saved" ? "Saved" : ""}</span>

          <span className="status"><span className="dot" />Connected<span className="muted"> · v{st.info.fw}</span></span>

        </>

      }

      tabs={tabs}

    >

      {tab === "Performance" && <Performance api={api} />}

      {tab === "Keymap" && <Keymap api={api} />}

      {tab === "Lighting" && <Lighting api={api} />}

      {tab === "Scripts" && <Scripts api={api} />}
      {tab === "Device" && <DevicePage api={api} />}

      {err && <p className="err">{err}</p>}

    </Shell>

  );

}



function Shell({ children, right, tabs }: { children: React.ReactNode; right?: React.ReactNode; tabs?: React.ReactNode }) {

  return (

    <div className="app">

      <header>

        <span className="brand">WIN68 HE</span>

        {tabs}

        <div className="spacer" />

        {right}

      </header>

      <main>{children}</main>

    </div>

  );

}
