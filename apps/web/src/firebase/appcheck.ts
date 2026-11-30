import type { FirebaseApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from "firebase/app-check";
import { recaptchaSiteKey } from "./config.ts";
import { errorMessage } from "./app.ts";
import { setFirebaseStatus } from "./status.ts";
import { readLocal, STORAGE_KEYS, writeLocal } from "./storage.ts";

declare global {
  // eslint-disable-next-line no-var
  var FIREBASE_APPCHECK_DEBUG_TOKEN: string | boolean | undefined;
}

let appCheck: AppCheck | null = null;

/** The debug token the user typed into Settings (kept only in this browser's localStorage). */
export function getStoredDebugToken(): string | null {
  const t = readLocal(STORAGE_KEYS.appCheckDebugToken);
  return t && t.trim() ? t.trim() : null;
}

/** Save or clear the debug token. Takes effect after a reload (App Check initialises once). */
export function setStoredDebugToken(token: string | null): void {
  writeLocal(STORAGE_KEYS.appCheckDebugToken, token && token.trim() ? token.trim() : null);
}

/**
 * Initialise App Check before any other Firebase product.
 * - A debug token from Settings wins (string form of FIREBASE_APPCHECK_DEBUG_TOKEN).
 * - In `vite dev` without a token, `true` makes the SDK print a token to the console for registration.
 * - Otherwise reCAPTCHA Enterprise with the site key from config/firebase.json.
 * With no token and no site key App Check stays off and cloud features show "cloud unavailable".
 */
export function initAppCheck(app: FirebaseApp): AppCheck | null {
  if (appCheck) return appCheck;
  const debugToken = getStoredDebugToken();
  const debug: string | true | undefined = debugToken ?? (import.meta.env.DEV ? true : undefined);
  if (!debug && !recaptchaSiteKey) {
    setFirebaseStatus({ appCheck: "off" });
    return null;
  }
  try {
    if (debug) globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = debug;
    appCheck = initializeAppCheck(app, {
      // In debug mode the SDK uses the debug provider; the site key is only a required placeholder.
      provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey ?? "debug-mode-placeholder"),
      isTokenAutoRefreshEnabled: true,
    });
    setFirebaseStatus({ appCheck: debug ? "debug" : "recaptcha" });
  } catch (err) {
    appCheck = null;
    setFirebaseStatus({ appCheck: "error", lastError: errorMessage(err) });
  }
  return appCheck;
}
