/**
 * Firebase bootstrap for the web desk. Order: app -> App Check (before any other product) -> Auth,
 * Firestore, Remote Config. Everything is optional: with placeholder config the app runs in offline mode.
 */
import { getFirebaseApp } from "./app.ts";
import { initAppCheck } from "./appcheck.ts";
import { ensureSignedIn, initAuth } from "./auth.ts";
import { initFirestore } from "./firestore.ts";
import { initRemoteConfig, refreshRemoteConfig } from "./remoteConfig.ts";

let started = false;

export function initFirebase(): void {
  if (started) return;
  started = true;
  const app = getFirebaseApp();
  if (!app) return;
  initAppCheck(app);
  initAuth(app);
  initFirestore(app);
  initRemoteConfig(app);

  const goOnline = () => {
    void ensureSignedIn();
    void refreshRemoteConfig();
  };
  if (typeof navigator === "undefined" || navigator.onLine) goOnline();
  if (typeof window !== "undefined") window.addEventListener("online", goOnline);
}

export { getFirebaseApp } from "./app.ts";
export { useFirebaseStatus, getFirebaseStatus, isCloudPossible } from "./status.ts";
export { getDb } from "./firestore.ts";
export { ensureSignedIn, getCurrentUser } from "./auth.ts";
export { getConfig, subscribeConfig, refreshRemoteConfig, RC_DEFAULTS, type IrisRemoteConfig } from "./remoteConfig.ts";
export {
  generate,
  getOnDeviceAvailability,
  downloadOnDeviceModel,
  isCloudAvailable,
  parseJsonOutput,
  TASK_MODE,
  type AiTask,
  type GenerateOptions,
  type GenerateResult,
  type GenerateSource,
  type OnDeviceAvailability,
} from "./ai.ts";
