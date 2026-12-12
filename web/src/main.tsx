import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App";
import "./styles.css";

// Check for a new deploy on load, every 30 min, and when the app comes back to the foreground.
registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    setInterval(() => reg.update(), 30 * 60_000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update(); });
  },
});
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
