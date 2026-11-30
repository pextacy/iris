import type { FirebaseApp } from "firebase/app";
import { getAuth, onAuthStateChanged, signInAnonymously, type Auth, type User } from "firebase/auth";
import { errorMessage } from "./app.ts";
import { setFirebaseStatus } from "./status.ts";

let auth: Auth | null = null;
let currentUser: User | null = null;
let signInPromise: Promise<User | null> | null = null;

export function initAuth(app: FirebaseApp): Auth | null {
  if (auth) return auth;
  try {
    auth = getAuth(app);
    onAuthStateChanged(auth, (user) => {
      currentUser = user;
      setFirebaseStatus({ auth: user ? "signed-in" : "pending", uid: user?.uid ?? null });
    });
  } catch (err) {
    auth = null;
    setFirebaseStatus({ auth: "error", lastError: errorMessage(err) });
  }
  return auth;
}

export function getCurrentUser(): User | null {
  return currentUser ?? auth?.currentUser ?? null;
}

/**
 * Anonymous sign-in. Resolves to null (never throws) when Firebase is off or the network is down;
 * call again later (e.g. on the `online` event).
 */
export function ensureSignedIn(): Promise<User | null> {
  if (!auth) return Promise.resolve(null);
  const existing = getCurrentUser();
  if (existing) return Promise.resolve(existing);
  if (signInPromise) return signInPromise;
  const a = auth;
  setFirebaseStatus({ auth: "pending" });
  signInPromise = signInAnonymously(a)
    .then((cred) => cred.user)
    .catch((err: unknown) => {
      setFirebaseStatus({ auth: "error", lastError: errorMessage(err) });
      return null;
    })
    .finally(() => {
      signInPromise = null;
    });
  return signInPromise;
}
