import GlareHover from "../components/GlareHover";

export default function Home() {
  const docs = import.meta.env.DEV ? "http://localhost:3000/documentation/" : "/documentation/";
  return <div className="home">
    <main className="home-stage" onPointerMove={(event) => {
      if (event.pointerType !== "mouse") return;
      const bounds = event.currentTarget.getBoundingClientRect();
      event.currentTarget.style.setProperty("--model-x", ((event.clientX - bounds.left) / bounds.width - 0.5) * 18 + "px");
      event.currentTarget.style.setProperty("--model-y", ((event.clientY - bounds.top) / bounds.height - 0.5) * 12 + "px");
    }} onPointerLeave={(event) => {
      event.currentTarget.style.removeProperty("--model-x");
      event.currentTarget.style.removeProperty("--model-y");
    }}>
      <GlareHover className="home-glare" width="100%" height="100%" borderRadius="0" mode="follow"
        glareColor="#d6c6ff" glareOpacity={0.13} glareSize={52} rimGlint={false}>
        <img className="home-keyboard" src="/mirage-keyboard.webp" width={1500} height={630} alt="" />
      </GlareHover>
      <div className="home-copy">
        <p>AULA WIN68 HE</p>
        <h1>Mirage<span>68</span></h1>
        <div className="btnrow home-actions">
          <a className="btn primary" href="/flash">Flash</a>
          <a className="btn" href={docs}>Docs</a>
        </div>
      </div>
    </main>
    <div className="home-footer"><a href="/community">Community</a></div>
  </div>;
}
