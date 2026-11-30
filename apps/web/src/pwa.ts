import { useSyncExternalStore } from "react";
import { registerSW } from "virtual:pwa-register";

export interface PwaState {
  supported: boolean;
  registered: boolean;
  offlineReady: boolean;
  error: string | null;
}

let state: PwaState = {
  supported: typeof navigator !== "undefined" && "serviceWorker" in navigator,
  registered: false,
  offlineReady: false,
  error: null,
};
const listeners = new Set<() => void>();

function set(patch: Partial<PwaState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

/** Register /sw.js (production builds only; vite dev has no service worker). */
export function initPwa(): void {
  if (!state.supported || import.meta.env.DEV) return;
  try {
    registerSW({
      immediate: true,
      onRegisteredSW: () => set({ registered: true }),
      onOfflineReady: () => set({ offlineReady: true }),
      onRegisterError: (e: unknown) => set({ error: e instanceof Error ? e.message : String(e) }),
    });
    void navigator.serviceWorker.ready.then(() => set({ registered: true, offlineReady: true })).catch(() => {});
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) });
  }
}

export function usePwaState(): PwaState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
