import { useState } from "react";
import { downloadProfile, PROFILE_LIMIT, readProfile, type Profile } from "../profiles";

export default function Profiles({ current, staged, stage, apply, busy }: {
  current: Profile | null;
  staged: Profile | null;
  stage: (profile: Profile | null) => void;
  apply: (profile: Profile) => Promise<void>;
  busy: boolean;
}) {
  const [status, setStatus] = useState("");
  return <div className="page profiles-page">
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
      <label className="flash-file">Choose a Mirage settings file
        <input type="file" accept=".json,application/json" disabled={busy} onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          stage(null);
          setStatus("");
          try {
            if (file.size > PROFILE_LIMIT) throw new Error("Profile exceeds 64 KB.");
            stage(readProfile(await file.text()));
          } catch (error) { setStatus(String(error)); }
        }} />
      </label>
      {staged && <>
        <p>Ready to restore · SI2828HEARGB · {staged.travelMm} mm · {staged.settings.scripts.length} saved scripts</p>
        {!!staged.settings.scripts.length && <details>
          <summary>Review scripts in this profile</summary>
          {staged.settings.scripts.map((script, i) => <div key={i}><h4>{script.name}</h4><pre>{script.src}</pre></div>)}
        </details>}
        <button className="btn danger" disabled={!current || busy} onClick={async () => {
          if (!window.confirm("Replace the connected keyboard’s settings and scripts with this profile?")) return;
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
