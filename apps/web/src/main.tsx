import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { initFirebase } from "./firebase/index.ts";
import { initPwa } from "./pwa.ts";
import { applyTheme, getThemePref } from "./ui/theme.ts";
import "./ui/theme.css";

applyTheme(getThemePref());
try {
  initFirebase();
} catch (err) {
  // Never block offline features on Firebase.
  console.warn("[iris] Firebase init failed; running offline", err);
}
initPwa();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
