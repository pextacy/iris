import { initializeApp, type FirebaseApp } from "firebase/app";
import { firebaseAppOptions, isFirebaseConfigured } from "./config.ts";
import { setFirebaseStatus } from "./status.ts";

let app: FirebaseApp | null = null;
let attempted = false;

/**
 * Returns the Firebase app, or null in offline mode (placeholder config or init failure).
 * Offline features must never depend on a non-null result.
 */
export function getFirebaseApp(): FirebaseApp | null {
  if (attempted) return app;
  attempted = true;
  setFirebaseStatus({ configured: isFirebaseConfigured });
  if (!isFirebaseConfigured) return null;
  try {
    app = initializeApp(firebaseAppOptions());
    setFirebaseStatus({ appReady: true });
  } catch (err) {
    app = null;
    setFirebaseStatus({ appReady: false, lastError: errorMessage(err) });
  }
  return app;
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
