/** localStorage helpers that never throw (private windows, blocked storage). */
export function readLocal(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

export function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, value);
  } catch {
    /* storage unavailable: setting only lasts for this session */
  }
}

export const STORAGE_KEYS = {
  appCheckDebugToken: "iris.appcheck.debugToken",
  lang: "iris.lang",
  theme: "iris.theme",
} as const;
