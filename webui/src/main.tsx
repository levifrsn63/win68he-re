import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

const Home = lazy(() => import("./pages/Home"));

const path = location.pathname.replace(/\/$/, "");
const home = (path === "" || path === "/home") && !new URLSearchParams(location.search).has("demo");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {home ? <Suspense fallback={null}><Home /></Suspense> : <App />}
  </StrictMode>,
);
