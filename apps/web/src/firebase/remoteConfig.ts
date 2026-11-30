import type { FirebaseApp } from "firebase/app";
import { ensureInitialized, fetchAndActivate, getRemoteConfig, getValue, type RemoteConfig } from "firebase/remote-config";
import defaultsJson from "@spec/remote-config.json";
import { errorMessage } from "./app.ts";
import { setFirebaseStatus } from "./status.ts";

/** Typed Remote Config values. Defaults come from spec/remote-config.json. */
export interface IrisRemoteConfig {
  guides_version: string;
  retrieval_threshold: number;
  retrieval_top_k: number;
  retrieval_min_matched_terms: number;
  retrieval_min_coverage: number;
  triage_cloud_batch_threshold: number;
  cloud_model: string;
  prompts_version: string;
  feature_digest: boolean;
  feature_translate: boolean;
}

export const RC_DEFAULTS: IrisRemoteConfig = defaultsJson as IrisRemoteConfig;

let rc: RemoteConfig | null = null;
let values: IrisRemoteConfig = { ...RC_DEFAULTS };
const listeners = new Set<() => void>();

/** Current values (defaults until a fetch succeeds). Synchronous and always available. */
export function getConfig(): IrisRemoteConfig {
  return values;
}

/**
 * Raw string value of a Remote Config key that has no typed default (e.g. `prompt_<id>` JSON templates).
 * Null offline before the first activation, with no Firebase app, or when the key is unset.
 */
export function getRemoteString(key: string): string | null {
  if (!rc) return null;
  try {
    const v = getValue(rc, key);
    if (v.getSource() !== "remote") return null;
    const s = v.asString();
    return s.trim() ? s : null;
  } catch {
    return null;
  }
}

export function subscribeConfig(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

function readAll(r: RemoteConfig): IrisRemoteConfig {
  const out = { ...RC_DEFAULTS } as Record<string, unknown>;
  for (const [key, def] of Object.entries(RC_DEFAULTS)) {
    const v = getValue(r, key);
    if (typeof def === "number") {
      const n = v.asNumber();
      out[key] = Number.isFinite(n) ? n : def;
    } else if (typeof def === "boolean") {
      out[key] = v.getSource() === "static" ? def : v.asBoolean();
    } else {
      out[key] = v.asString() || def;
    }
  }
  return out as unknown as IrisRemoteConfig;
}

export function initRemoteConfig(app: FirebaseApp): void {
  if (rc) return;
  try {
    rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 3_600_000;
    rc.settings.fetchTimeoutMillis = 10_000;
    rc.defaultConfig = { ...RC_DEFAULTS } as unknown as Record<string, string | number | boolean>;
    values = readAll(rc);
    // Load the last activated values from IndexedDB so tuned thresholds and prompt templates also apply
    // offline (a fetch only happens when online).
    const r = rc;
    void ensureInitialized(r)
      .then(() => {
        if (rc !== r) return;
        values = readAll(r);
        for (const l of listeners) l();
      })
      .catch(() => {
        /* no stored config: defaults stay in effect */
      });
  } catch (err) {
    rc = null;
    setFirebaseStatus({ remoteConfig: "error", lastError: errorMessage(err) });
  }
}

/** Fetch and activate when online. Errors are swallowed (defaults stay in effect). */
export async function refreshRemoteConfig(): Promise<void> {
  if (!rc || (typeof navigator !== "undefined" && !navigator.onLine)) return;
  try {
    await fetchAndActivate(rc);
    values = readAll(rc);
    setFirebaseStatus({ remoteConfig: "fetched" });
    for (const l of listeners) l();
  } catch (err) {
    setFirebaseStatus({ remoteConfig: "error", lastError: errorMessage(err) });
  }
}
