/**
 * PWA boot entry, injected into index.html by the `iris-pwa-boot` plugin in vite.config.ts.
 * Captures the install prompt early and renders three small, dismissable notices outside the
 * React tree (so they work even if a feature page crashes):
 *   - install:  "Install Iris so it opens without internet"
 *   - update:   a new version is ready; applied only when the user taps it (no surprise reloads)
 *   - offline:  one-time confirmation that the app shell is cached
 * Copy is Turkish + English and follows the language chosen in the app.
 */
import "./sw-ui.css";
import {
  applyUpdate,
  clearOfflineJustReady,
  getInstallState,
  promptInstall,
  startInstallTracking,
  subscribeInstall,
} from "./install.ts";

type Lang = "tr" | "en";

const COPY = {
  tr: {
    installTitle: "Iris'i yükleyin",
    installBody: "Yüklenince internet yokken de ana ekrandan açılır.",
    install: "Yükle",
    notNow: "Şimdi değil",
    updateTitle: "Iris'in yeni sürümü hazır",
    updateBody: "Yazdığınız mesajı gönderdikten sonra güncelleyin; sayfa yenilenecek.",
    update: "Güncelle",
    later: "Sonra",
    offlineTitle: "Iris artık internetsiz çalışır",
    offlineBody: "Uygulama ve rehber bu cihaza kaydedildi.",
    close: "Kapat",
    region: "Uygulama bildirimleri",
  },
  en: {
    installTitle: "Install Iris",
    installBody: "Once installed it opens from your home screen even without internet.",
    install: "Install",
    notNow: "Not now",
    updateTitle: "A new version of Iris is ready",
    updateBody: "Send any message you are writing first; updating reloads the page.",
    update: "Update",
    later: "Later",
    offlineTitle: "Iris now works offline",
    offlineBody: "The app and the guide are saved on this device.",
    close: "Close",
    region: "App notices",
  },
} as const satisfies Record<Lang, Record<string, string>>;

const LANG_KEY = "iris.lang"; // same key as STORAGE_KEYS.lang
const DISMISS_KEY = "iris.pwa.installDismissedAt";
const OFFLINE_SHOWN_KEY = "iris.pwa.offlineNoticeShown";
const INSTALL_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;

function read(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}
function write(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    /* storage blocked: notice may show again next visit */
  }
}

function currentLang(): Lang {
  const htmlLang = document.documentElement.lang;
  if (htmlLang === "tr" || htmlLang === "en") return htmlLang;
  const stored = read(LANG_KEY);
  if (stored === "tr" || stored === "en") return stored;
  return navigator.language.toLowerCase().startsWith("en") ? "en" : "tr";
}

// Session-only dismissals (update "Later", offline "Close").
let updateDismissed = false;
let offlineDismissed = false;
let offlineShowing = false;
let offlineTimer: number | undefined;

function installSnoozed(): boolean {
  const at = Number(read(DISMISS_KEY));
  return Number.isFinite(at) && at > 0 && Date.now() - at < INSTALL_SNOOZE_MS;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; attrs?: Record<string, string> } = {},
  children: Node[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  for (const c of children) node.appendChild(c);
  return node;
}

function button(label: string, primary: boolean, onClick: () => void): HTMLButtonElement {
  const b = el("button", { className: primary ? "btn btn-primary" : "btn btn-ghost", text: label, attrs: { type: "button" } });
  b.addEventListener("click", onClick);
  return b;
}

function notice(
  kind: "install" | "update" | "offline",
  title: string,
  body: string,
  actions: HTMLButtonElement[],
): HTMLElement {
  return el("div", { className: `pwa-notice pwa-notice-${kind}`, attrs: { role: "status" } }, [
    el("div", { className: "pwa-notice-text" }, [
      el("p", { className: "pwa-notice-title", text: title }),
      el("p", { className: "pwa-notice-body", text: body }),
    ]),
    el("div", { className: "pwa-notice-actions" }, actions),
  ]);
}

let host: HTMLElement | null = null;
let lastKey = "";

function render(): void {
  if (!host) return;
  const s = getInstallState();
  const lang = currentLang();
  const t = COPY[lang];

  const showUpdate = s.updateReady && !updateDismissed;
  const showOffline = s.offlineJustReady && !offlineDismissed && (offlineShowing || read(OFFLINE_SHOWN_KEY) !== "1");
  const showInstall = s.canInstall && !s.installed && !installSnoozed();

  // Re-render only when something visible changed (keeps keyboard focus stable).
  const key = `${lang}|${showUpdate}|${showOffline}|${showInstall}`;
  if (key === lastKey) return;
  lastKey = key;

  host.replaceChildren();
  host.setAttribute("aria-label", t.region);

  // At most one notice at a time, most important first.
  if (showUpdate) {
    host.appendChild(
      notice("update", t.updateTitle, t.updateBody, [
        button(t.update, true, () => applyUpdate()),
        button(t.later, false, () => {
          updateDismissed = true;
          render();
        }),
      ]),
    );
  } else if (showOffline) {
    write(OFFLINE_SHOWN_KEY, "1");
    offlineShowing = true;
    const dismiss = () => {
      offlineDismissed = true;
      offlineShowing = false;
      window.clearTimeout(offlineTimer);
      clearOfflineJustReady();
      render();
    };
    host.appendChild(notice("offline", t.offlineTitle, t.offlineBody, [button(t.close, false, dismiss)]));
    if (offlineTimer === undefined) offlineTimer = window.setTimeout(dismiss, 8000);
  } else if (showInstall) {
    host.appendChild(
      notice("install", t.installTitle, t.installBody, [
        button(t.install, true, () => {
          void promptInstall().then((outcome) => {
            if (outcome === "dismissed") write(DISMISS_KEY, String(Date.now()));
            render();
          });
        }),
        button(t.notNow, false, () => {
          write(DISMISS_KEY, String(Date.now()));
          render();
        }),
      ]),
    );
  }
  host.hidden = host.childElementCount === 0;
}

function mount(): void {
  host = el("aside", { className: "pwa-notices", attrs: { "aria-live": "polite" } });
  host.hidden = true;
  document.body.appendChild(host);
  subscribeInstall(render);
  // Follow in-app language switches (I18nProvider sets <html lang>).
  new MutationObserver(() => render()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["lang"],
  });
  render();
}

try {
  startInstallTracking();
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount, { once: true });
  else mount();
} catch (err) {
  // Install/update notices are a convenience; never let them break the app.
  console.warn("[iris] PWA notices unavailable", err);
}
