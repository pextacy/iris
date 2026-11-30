/**
 * PWA install + update state, shared by the boot banners (src/sw/boot.ts) and any React page
 * (e.g. Settings) through usePwaInstall(). Plain module state: the boot entry and the app import
 * the same module instance, so `beforeinstallprompt` captured at startup is available later.
 *
 * Updates are never applied silently: a new service worker waits until the user taps "Update",
 * because a surprise reload could wipe a status message that is being typed during an emergency.
 */
import { useSyncExternalStore } from "react";

/** Chrome's non-standard install event. */
interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export interface InstallState {
  /** The browser offered an install prompt we can trigger from a click. */
  canInstall: boolean;
  /** Running as an installed app (standalone window) or installed during this session. */
  installed: boolean;
  /** A new version is downloaded and waiting for the user to apply it. */
  updateReady: boolean;
  /** Service worker took control for the first time: the app shell is cached for offline use. */
  offlineJustReady: boolean;
}

let deferred: BeforeInstallPromptEvent | null = null;
let waitingWorker: ServiceWorker | null = null;
let reloadOnControllerChange = false;

let state: InstallState = {
  canInstall: false,
  installed: isStandalone(),
  updateReady: false,
  offlineJustReady: false,
};
const listeners = new Set<() => void>();

function set(patch: Partial<InstallState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) {
    try {
      l();
    } catch {
      /* a broken listener must not stop the others */
    }
  }
}

export function getInstallState(): InstallState {
  return state;
}

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    if (window.matchMedia?.("(display-mode: minimal-ui)").matches) return true;
  } catch {
    /* ignore */
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Shows the browser's install dialog. Must be called from a user gesture. */
export async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
  const ev = deferred;
  if (!ev) return "unavailable";
  deferred = null; // a prompt event can only be used once
  set({ canInstall: false });
  try {
    await ev.prompt();
    const choice = await ev.userChoice;
    if (choice.outcome === "accepted") set({ installed: true });
    return choice.outcome;
  } catch {
    return "unavailable";
  }
}

/** Activates the waiting service worker and reloads once it controls the page. */
export function applyUpdate(): void {
  const w = waitingWorker;
  if (!w) {
    window.location.reload();
    return;
  }
  reloadOnControllerChange = true;
  try {
    w.postMessage({ type: "SKIP_WAITING" });
  } catch {
    window.location.reload();
  }
}

export function clearOfflineJustReady(): void {
  if (state.offlineJustReady) set({ offlineJustReady: false });
}

function trackWaiting(reg: ServiceWorkerRegistration): void {
  const markWaiting = (w: ServiceWorker | null) => {
    // Only an *update* needs the prompt; the very first install has no controller yet.
    if (w && navigator.serviceWorker.controller) {
      waitingWorker = w;
      set({ updateReady: true });
    }
  };
  markWaiting(reg.waiting);
  reg.addEventListener("updatefound", () => {
    const installing = reg.installing;
    if (!installing) return;
    installing.addEventListener("statechange", () => {
      if (installing.state === "installed") markWaiting(reg.waiting ?? installing);
    });
  });
}

let started = false;

/** Wire up listeners. Call once, as early as possible (beforeinstallprompt fires soon after load). */
export function startInstallTracking(): void {
  if (started || typeof window === "undefined") return;
  started = true;

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // we show our own, dismissable banner instead of the mini-infobar
    deferred = e as BeforeInstallPromptEvent;
    set({ canInstall: !state.installed });
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    set({ installed: true, canInstall: false });
  });

  if (!("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller;

  sw.addEventListener("controllerchange", () => {
    if (reloadOnControllerChange) {
      reloadOnControllerChange = false;
      window.location.reload();
      return;
    }
    if (!hadController) set({ offlineJustReady: true });
  });

  // registerSW() in src/pwa.ts performs the registration; we only observe it.
  sw.ready
    .then((reg) => {
      trackWaiting(reg);
      // Look for a new version now and then while the tab stays open (cheap: sw.js is no-cache).
      window.setInterval(
        () => {
          if (navigator.onLine) reg.update().catch(() => {});
        },
        60 * 60 * 1000,
      );
    })
    .catch(() => {});
}

/** React view of the install/update state. */
export function usePwaInstall(): InstallState {
  return useSyncExternalStore(subscribeInstall, getInstallState, getInstallState);
}
