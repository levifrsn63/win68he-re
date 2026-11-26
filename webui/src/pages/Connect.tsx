import GlareHover from "../components/GlareHover";

export default function Connect({ supported, connect, flash, profiles }: {
  supported: boolean;
  connect: () => void;
  flash: () => void;
  profiles: () => void;
}) {
  const docs = import.meta.env.DEV ? "http://localhost:3000/documentation/" : "/documentation/";
  return <div className="portal">
    <section className="portal-hero" aria-labelledby="portal-title">
      <p className="portal-model">Custom firmware for the AULA WIN68 HE</p>
      <h1 id="portal-title">Make every key<br /><span>feel like yours.</span></h1>
      <p className="portal-intro">Dial in actuation and rapid trigger, remap layers, and write scripts that run on the keyboard.</p>
      <div className="btnrow portal-actions">
        <button className="btn primary" disabled={!supported} onClick={connect}>Connect keyboard</button>
        <button className="btn" onClick={flash}>Install firmware</button>
      </div>
      <p className="portal-compatibility">{supported ? "Wired SI2828HEARGB · Connects over USB"
        : "Open in desktop Chrome or Edge to connect over USB."}</p>
    </section>
    <GlareHover className="product-stage" width="100%" borderRadius="24px" glareColor="#dad5ff"
      glareOpacity={0.12} glareSize={44} transitionDuration={1250}>
      <div className="product-caption"><span>WIN68 HE</span><span>68 keys · Hall effect</span></div>
      <img className="product-render" src="./mirage-keyboard.webp" width={1500} height={630}
        alt="Three-quarter render of the black WIN68 HE keyboard with violet backlighting" />
    </GlareHover>
    <section className="portal-resources" aria-labelledby="resources-title">
      <h2 id="resources-title">Set up your board</h2>
      <div className="resource-grid">
        <button onClick={flash}><strong>Firmware</strong><span>Install Mirage or restore AULA stock firmware.</span></button>
        <button onClick={profiles}><strong>Profiles</strong><span>Back up a setup or restore a shared preset.</span></button>
        <a href={docs}><strong>Documentation</strong><span>Get started with flashing, configuration and scripting.</span></a>
      </div>
    </section>
  </div>;
}
