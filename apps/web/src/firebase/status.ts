/**
 * Small observable store describing the Firebase / cloud state, read by the UI via useFirebaseStatus().
 * Never holds secrets (the App Check debug token itself is not stored here).
 */
import { useSyncExternalStore } from "react";

export type AppCheckState = "off" | "debug" | "recaptcha" | "error";
export type AuthState = "off" | "pending" | "signed-in" | "error";
export type RemoteConfigState = "defaults" | "fetched" | "error";

export interface FirebaseStatus {
  /** config/firebase.json has real values. */
  configured: boolean;
  /** initializeApp succeeded. */
  appReady: boolean;
  appCheck: AppCheckState;
  auth: AuthState;
  uid: string | null;
  firestore: "off" | "persistent" | "memory";
  remoteConfig: RemoteConfigState;
  /** Last cloud error message shown in Settings diagnostics. */
  lastError: string | null;
}

let state: FirebaseStatus = {
  configured: false,
  appReady: false,
  appCheck: "off",
  auth: "off",
  uid: null,
  firestore: "off",
  remoteConfig: "defaults",
  lastError: null,
};

const listeners = new Set<() => void>();

export function getFirebaseStatus(): FirebaseStatus {
  return state;
}

export function setFirebaseStatus(patch: Partial<FirebaseStatus>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function subscribeFirebaseStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useFirebaseStatus(): FirebaseStatus {
  return useSyncExternalStore(subscribeFirebaseStatus, getFirebaseStatus, getFirebaseStatus);
}

/**
 * Cloud features are usable only when Firebase is configured and App Check can issue tokens
 * (AI Logic enforces App Check). Callers still need navigator.onLine.
 */
export function isCloudPossible(s: FirebaseStatus = state): boolean {
  return s.appReady && (s.appCheck === "debug" || s.appCheck === "recaptcha");
}
