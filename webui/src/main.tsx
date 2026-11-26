import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
