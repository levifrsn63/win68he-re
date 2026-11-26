import { useConfirmation } from "../components/Confirmation";
import { useState } from "react";
import FilePicker from "../components/FilePicker";
import { downloadProfile, PROFILE_LIMIT, readProfile, type Profile } from "../profiles";

export default function Profiles({ current, staged, stage, apply, busy }: {
  current: Profile | null;
  staged: Profile | null;
  stage: (profile: Profile | null) => void;
  apply: (profile: Profile) => Promise<void>;
  busy: boolean;
}) {
  const { ask, confirmation } = useConfirmation();
  const [status, setStatus] = useState("");
  return <div className="page profiles-page">
    {confirmation}
    <div className="section-heading"><h1>Profiles</h1><p>Back up your setup or restore a preset to the keyboard.</p></div>
    <div className="profile-grid">
    <section className="card">
      <h3>Export settings</h3>
      <p>Includes both keymap layers, actuation and rapid trigger, RGB, SOCD, rollover, switch travel and saved scripts.</p>
      <p className="hint">USB names and sensor calibration stay on each keyboard.</p>
      <button className="btn primary" disabled={!current || busy} onClick={() => current && downloadProfile(current)}>
        Export settings
      </button>
      {!current && <p className="hint">Connect a keyboard to export its settings.</p>}
    </section>
    <section className="card">
      <h3>Import settings</h3>
      <FilePicker title="Choose a Mirage settings file" formats="JSON · up to 64 KB"
        accept=".json,application/json" disabled={busy} onFile={async (file) => {
          stage(null);
          setStatus("");
          try {
            if (file.size > PROFILE_LIMIT) throw new Error("Profile exceeds 64 KB.");
            stage(readProfile(await file.text()));
          } catch (error) { setStatus(String(error)); }
        }} />
      {staged && <>
        <p>Ready to restore · SI2828HEARGB · {staged.travelMm} mm · {staged.settings.scripts.length} saved scripts</p>
        {!!staged.settings.scripts.length && <details>
          <summary>Review scripts in this profile</summary>
          {staged.settings.scripts.map((script, i) => <div key={i}><h4>{script.name}</h4><pre>{script.src}</pre></div>)}
        </details>}
        <button className="btn danger" disabled={!current || busy} onClick={async () => {
          if (!await ask({ title: "Apply this profile?", action: "Replace settings",
            detail: "This replaces the connected keyboard’s settings and scripts." })) return;
          setStatus("");
          try { await apply(staged); setStatus("Settings restored and saved to the keyboard."); }
          catch (error) { setStatus(String(error)); }
        }}>{busy ? "Restoring…" : "Apply to keyboard"}</button>
        {!current && <p className="hint">Connect a keyboard to apply this profile.</p>}
      </>}
      {status && <p role="status">{status}</p>}
    </section>
    </div>
  </div>;
}
