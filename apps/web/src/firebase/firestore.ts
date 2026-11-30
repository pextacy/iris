import type { FirebaseApp } from "firebase/app";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
import { errorMessage } from "./app.ts";
import { setFirebaseStatus } from "./status.ts";

let db: Firestore | null = null;

/** Firestore with IndexedDB persistence so the family board survives offline and reloads. */
export function initFirestore(app: FirebaseApp): Firestore | null {
  if (db) return db;
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
    setFirebaseStatus({ firestore: "persistent" });
  } catch (err) {
    try {
      db = getFirestore(app);
      setFirebaseStatus({ firestore: "memory", lastError: errorMessage(err) });
    } catch (err2) {
      db = null;
      setFirebaseStatus({ firestore: "off", lastError: errorMessage(err2) });
    }
  }
  return db;
}

/** Firestore instance or null in offline mode. Feature code must handle null. */
export function getDb(): Firestore | null {
  return db;
}
