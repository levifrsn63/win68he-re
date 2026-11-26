import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import Home from "./pages/Home";
import "@fontsource-variable/mona-sans/standard.css";
import "@fontsource-variable/instrument-sans/standard.css";
import "@fontsource-variable/schibsted-grotesk/wght.css";
import "@fontsource-variable/hanken-grotesk/wght.css";
import "@fontsource-variable/onest/wght.css";
import "@fontsource-variable/manrope/wght.css";
import "@fontsource-variable/bricolage-grotesque/standard.css";
import { applyFont } from "./fonts";
import "./styles.css";

applyFont();

const path = location.pathname.replace(/\/$/, "");
const legacyAppLink = new URLSearchParams(location.search).has("demo") ||
  ["#profiles", "#community"].includes(location.hash);
const home = (path === "" || path === "/home") && !legacyAppLink;
if (home && path === "") history.replaceState(null, "", "/home" + location.search + location.hash);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {home ? <Home /> : <App />}
  </StrictMode>,
);
