import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Polices auto-hébergées du site (Fraunces, Instrument Sans, IBM Plex Sans Arabic).
import "@site/styles/fonts.css";
import "./styles/app.css";
import App from "./App.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Hors ligne sur place : le service worker garde l'app, la page Pass garde ses données.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
