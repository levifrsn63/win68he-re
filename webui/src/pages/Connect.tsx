import GlareHover from "../components/GlareHover";
import layout from "../../../docs/layout.json";

export default function Connect({ supported, connect, flash }: {
  supported: boolean;
  connect: () => void;
  flash: () => void;
}) {
  return <div className="portal">
    <section className="portal-hero">
      <div className="portal-copy">
        <p className="portal-model">AULA WIN68 HE</p>
        <h1>Mirage<span>68</span></h1>
        <p className="portal-intro">Tune how each key feels. Build layers, lighting and scripts that run right on your keyboard.</p>
        <div className="btnrow">
          <button className="btn primary" disabled={!supported} onClick={connect}>Connect keyboard</button>
          <button className="btn" onClick={flash}>Install or restore firmware</button>
        </div>
        <p className="hint">{supported ? "Connect a wired SI2828HEARGB running Mirage firmware."
          : "Open in desktop Chrome or Edge to connect over USB."}</p>
      </div>
      <GlareHover className="portal-art" width="100%" height="auto" borderRadius="28px"
        glareColor="#d5e6ff" glareOpacity={0.27} glareSize={50} transitionDuration={1050}>
        <div className="portal-halo" aria-hidden="true" />
        <div className="portal-keyboard" aria-hidden="true">
          {layout.keys.map(key => <span className="portal-cap" key={key.i}
            style={{ left: key.x / 16 * 100 + "%", top: key.y * 20 + "%",
              width: "calc(" + key.w / 16 * 100 + "% - 3px)" }}>{key.label}</span>)}
        </div>
      </GlareHover>
    </section>
  </div>;
}
