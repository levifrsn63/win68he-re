import { useConfirmation } from "../components/Confirmation";
import { useEffect, useState } from "react";
import FilePicker from "../components/FilePicker";
import SpotlightCard from "../components/SpotlightCard";
import type { Keyboard } from "../hid";
import { CUSTOM_URL, STOCK_URL, flashImage, selectBootloader, validateImage, type FirmwareImage } from "../flash";

export default function Flash({ keyboard, demo, onBusy, connect, error }: {
  keyboard: Keyboard | null;
  demo: boolean;
  onBusy: (active: boolean) => void;
  connect: () => Promise<void>;
  error: string;
}) {
  const { ask, confirmation } = useConfirmation();
  const [image, setImage] = useState<FirmwareImage | null>(null);
  const [boot, setBoot] = useState<HIDDevice | null>(null);
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState({ done: 0, count: 0 });
  const supported = !demo && "hid" in navigator;

  useEffect(() => {
    if (!boot) return;
    const disconnect = (event: HIDConnectionEvent) => {
      if (event.device === boot) setBoot(null);
    };
    navigator.hid.addEventListener("disconnect", disconnect);
    return () => {
      navigator.hid.removeEventListener("disconnect", disconnect);
    };
  }, [boot]);

  useEffect(() => {
    if (busy !== "flash") return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  const run = async (mode: string, action: () => Promise<void>) => {
    setBusy(mode);
    setStatus("");
    try { await action(); } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy("");
      if (mode === "flash") onBusy(false);
    }
  };

  const prepare = async (buffer: Promise<ArrayBuffer>, builtIn = false) => {
    const selected = await validateImage(new Uint8Array(await buffer), builtIn);
    setImage(selected);
    setProgress({ done: 0, count: 0 });
    setStatus("Firmware verified. Connect the bootloader to continue.");
  };

  const loadCustom = () => run("image", async () => {
    setImage(null);
    const response = await fetch(CUSTOM_URL);
    if (!response.ok) throw new Error("Could not download the hosted firmware image.");
    await prepare(response.arrayBuffer(), true);
  });

  const install = async () => {
    if (!boot?.opened || !image || busy) return;
    if (!await ask({ title: "Flash " + image.label + "?", action: "Flash firmware",
      detail: "This erases saved settings and scripts." }) || !boot.opened) return;
    onBusy(true);
    void run("flash", async () => {
      try {
        await flashImage(boot, image, (done, count) => setProgress({ done, count }));
        setStatus(image.stock ? "Stock firmware written. Reconnect the keyboard to check that it starts."
          : "Custom firmware written. Open Configurator and connect the keyboard to check the installed version.");
      } catch (error) {
        throw new Error(String(error) + " Re-enter the bootloader before trying again.");
      } finally {
        setBoot(null);
        if (boot.opened) await boot.close().catch(() => {});
      }
    });
  };

  return (
    <div className="page narrow flash-page">
      {confirmation}
      <div className="section-heading"><h1>Firmware</h1><p>Install Mirage or restore the original AULA firmware.</p></div>
      <SpotlightCard className="flash-connect" spotlightColor="#ad8dff" intensity={0.13} flare={false} proximity={0}>
        <h2>Connect your keyboard</h2>
        <p>{keyboard ? "Mirage firmware is connected. Verify an image below to reboot into the bootloader."
          : "Already running Mirage? Connect over USB. For a stock keyboard, use the bootloader below."}</p>
        {!keyboard && <button className="btn primary" disabled={!supported || !!busy}
          onClick={() => void run("keyboard", connect)}>Connect keyboard</button>}
        {keyboard && <span className="status"><span className="dot" />{demo ? "Demo" : "Connected"}</span>}
        {error && <p role="alert">{error}</p>}
      </SpotlightCard>
      <section className="card">
        <h3>Firmware image</h3>
        <p>For the wired AULA WIN68 HE SI2828HEARGB. Check the model on the keyboard or its packaging.</p>
        <div className="btnrow">
          <button className="btn primary" disabled={!!busy} onClick={loadCustom}>Use custom firmware 0.6.0</button>
          <a className="btn" href={STOCK_URL} target="_blank" rel="noreferrer">Download AULA stock 3.14.30</a>
        </div>
        <FilePicker title="Choose a firmware image" formats=".bin or extracted AULA updater .exe"
          accept=".bin,.exe" disabled={!!busy} onFile={(file) => run("image", async () => {
            setImage(null);
            if (file.size > 8 * 1024 * 1024) throw new Error("The selected file is too large.");
            await prepare(file.arrayBuffer());
          })} />
        <p className="hint">For stock restore, unzip the AULA download and select its .exe. The page extracts and verifies the firmware locally.</p>
        {image && <p>Selected <strong>{image.label}</strong></p>}
      </section>
      <section className="card">
        <h3>Connect and flash</h3>
        <p>Unplug the keyboard. Hold <strong>S + G + C</strong> while plugging it back in, then release the keys.</p>
        <p className="hint">Flashing erases settings, saved scripts and custom USB names. Export any scripts first and keep the cable connected until writing completes.</p>
        {!supported && <p>{demo ? "Open the configurator without demo mode to access USB."
          : "Open this page in desktop Chrome or Edge for USB access."}</p>}
        <div className="btnrow">
          {!!keyboard && supported && <button className="btn" disabled={!image || !!busy || !!boot} onClick={async () => {
            if (await ask({ title: "Enter the bootloader?", action: "Reboot into bootloader",
              detail: "The keyboard stays in update mode until firmware is installed." }))
              void run("boot", async () => {
                await keyboard.rebootToBootloader();
                setStatus("Bootloader requested. Select Connect bootloader when the keyboard disconnects.");
              });
          }}>Reboot into bootloader</button>}
          <button className="btn" disabled={!supported || !!busy || !!boot} onClick={() => void run("connect", async () => {
            const device = await selectBootloader();
            setBoot(device);
            setStatus(device ? "Bootloader connected." : "No bootloader selected.");
          })}>{boot ? "Bootloader connected" : "Connect bootloader"}</button>
          <button className="btn danger" disabled={!supported || !image || !boot || !!busy} onClick={install}>
            {image?.stock ? "Restore stock firmware" : "Flash custom firmware"}
          </button>
        </div>
        {!!progress.count && <progress aria-label="Flash progress" value={progress.done} max={progress.count} />}
        <p role="status">{busy === "flash" ? progress.done ? "Writing firmware… " + progress.done + " / " + progress.count : "Erasing firmware…" : status}</p>
      </section>
    </div>
  );
}
