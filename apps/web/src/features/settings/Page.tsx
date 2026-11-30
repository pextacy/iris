import { useCallback, useEffect, useState } from "react";
import { settingsMessages } from "../../i18n/settings.ts";
import { useLang, useT, type TFn } from "../../i18n/index.ts";
import { Button, Card, LanguageSwitch, PageHeader, Pill, Progress, Row, SourceBadge, Stack } from "../../ui/index.ts";
import { getThemePref, setThemePref, type ThemePref } from "../../ui/theme.ts";
import { useOnline } from "../../hooks/useOnline.ts";
import { useRemoteConfig } from "../../hooks/useRemoteConfig.ts";
import { GuidesVersionNotice, bundledGuideVersions } from "../guide/VersionNotice.tsx";
import { promptsStatus } from "../../firebase/prompts.ts";
import { usePwaState } from "../../pwa.ts";
import { applyUpdate, promptInstall, usePwaInstall } from "../../sw/install.ts";
import { useFirebaseStatus, type FirebaseStatus } from "../../firebase/status.ts";
import { getStoredDebugToken, setStoredDebugToken } from "../../firebase/appcheck.ts";
import {
  downloadOnDeviceModel,
  cloudModelName,
  generate,
  getOnDeviceAvailability,
  isCloudAvailable,
  type GenerateResult,
  type OnDeviceAvailability,
} from "../../firebase/ai.ts";

type T = TFn<keyof (typeof settingsMessages)["en"]>;

function GeneralCard({ t }: { t: T }) {
  const [theme, setTheme] = useState<ThemePref>(getThemePref);
  const choose = (p: ThemePref) => {
    setTheme(p);
    setThemePref(p);
  };
  const options: Array<[ThemePref, string]> = [
    ["system", t("themeSystem")],
    ["light", t("themeLight")],
    ["dark", t("themeDark")],
  ];
  return (
    <Card aria-labelledby="set-general">
      <h2 id="set-general">{t("sectionGeneral")}</h2>
      <Stack>
        <div className="field">
          <span className="label">{t("language")}</span>
          <div>
            <LanguageSwitch />
          </div>
        </div>
        <div className="field">
          <span className="label">{t("theme")}</span>
          <div className="segmented" role="group" aria-label={t("theme")}>
            {options.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={theme === value} onClick={() => choose(value)}>
                {label}
              </button>
            ))}
          </div>
        </div>
      </Stack>
    </Card>
  );
}

function ConnectionCard({ t }: { t: T }) {
  const online = useOnline();
  const pwa = usePwaState();
  const inst = usePwaInstall();
  const offlineApp = !pwa.supported
    ? t("offlineAppUnsupported")
    : import.meta.env.DEV
      ? t("offlineAppDev")
      : pwa.offlineReady
        ? t("offlineAppReady")
        : t("offlineAppPending");
  return (
    <Card aria-labelledby="set-conn">
      <h2 id="set-conn">{t("sectionConnection")}</h2>
      <dl className="kv">
        <dt>{t("network")}</dt>
        <dd>
          <Pill tone={online ? "ok" : "warn"}>{online ? t("online") : t("offline")}</Pill>
        </dd>
        <dt>{t("offlineApp")}</dt>
        <dd>
          <Pill tone={pwa.offlineReady ? "ok" : "neutral"}>{offlineApp}</Pill>
          {pwa.error ? <span className="small muted"> {pwa.error}</span> : null}
        </dd>
        <dt>{t("installApp")}</dt>
        <dd>
          {inst.installed ? (
            <Pill tone="ok">{t("installed")}</Pill>
          ) : inst.canInstall ? (
            <Button onClick={() => void promptInstall()}>{t("installAction")}</Button>
          ) : (
            <span className="small muted">{t("installUnavailable")}</span>
          )}
        </dd>
        {inst.updateReady ? (
          <>
            <dt>{t("updateReady")}</dt>
            <dd>
              <Button variant="primary" onClick={applyUpdate}>
                {t("updateAction")}
              </Button>
            </dd>
          </>
        ) : null}
      </dl>
    </Card>
  );
}

function appCheckLabel(s: FirebaseStatus, t: T): [string, "ok" | "warn" | "bad"] {
  switch (s.appCheck) {
    case "debug":
      return [t("appCheckDebug"), "ok"];
    case "recaptcha":
      return [t("appCheckRecaptcha"), "ok"];
    case "error":
      return [t("appCheckError"), "bad"];
    default:
      return [t("appCheckOff"), "warn"];
  }
}

function CloudCard({ t }: { t: T }) {
  const s = useFirebaseStatus();
  const rc = useRemoteConfig();
  const [acLabel, acTone] = appCheckLabel(s, t);
  const authLabel =
    s.auth === "signed-in"
      ? t("authSignedIn")
      : s.auth === "pending"
        ? t("authPending")
        : s.auth === "error"
          ? t("authError")
          : t("authOff");
  const fsLabel =
    s.firestore === "persistent" ? t("firestorePersistent") : s.firestore === "memory" ? t("firestoreMemory") : t("firestoreOff");
  const prompts = promptsStatus();
  const rcLabel = s.remoteConfig === "fetched" ? t("rcFetched") : s.remoteConfig === "error" ? t("rcError") : t("rcDefaults");
  return (
    <Card aria-labelledby="set-cloud">
      <h2 id="set-cloud">{t("sectionCloud")}</h2>
      <dl className="kv">
        <dt>{t("firebaseConfig")}</dt>
        <dd>
          <Pill tone={s.configured ? "ok" : "warn"}>{s.configured ? t("configured") : t("notConfigured")}</Pill>
        </dd>
        <dt>{t("appCheck")}</dt>
        <dd>
          <Pill tone={acTone}>{acLabel}</Pill>
        </dd>
        <dt>{t("auth")}</dt>
        <dd>
          {authLabel}
          {s.uid ? <span className="mono small muted"> {s.uid.slice(0, 8)}…</span> : null}
        </dd>
        <dt>{t("firestore")}</dt>
        <dd>{fsLabel}</dd>
        <dt>{t("remoteConfig")}</dt>
        <dd>{rcLabel}</dd>
        <dt>{t("cloudModel")}</dt>
        <dd className="mono">{cloudModelName()}</dd>
        <dt>{t("guidePack")}</dt>
        <dd>
          <span className="mono">{[...new Set(bundledGuideVersions())].join(", ")}</span>
          <span className="small muted"> {t("guidePackAnnounced", { version: rc.guides_version || "—" })}</span>
        </dd>
        <dt>{t("promptsLabel")}</dt>
        <dd>
          {prompts.remoteIds.length > 0
            ? t("promptsRemote", { version: prompts.remoteVersion, ids: prompts.remoteIds.join(", ") })
            : t("promptsBundled", { version: prompts.bundledVersion })}
        </dd>
        {s.lastError ? (
          <>
            <dt>{t("lastError")}</dt>
            <dd className="small mono">{s.lastError}</dd>
          </>
        ) : null}
      </dl>
      <div style={{ marginTop: 12 }}>
        <GuidesVersionNotice showCurrent />
      </div>
      <details style={{ marginTop: 12 }}>
        <summary>{t("showValues")}</summary>
        <pre className="small" style={{ whiteSpace: "pre-wrap", margin: "8px 0 0" }}>
          {JSON.stringify(rc, null, 2)}
        </pre>
      </details>
    </Card>
  );
}

function DebugTokenCard({ t }: { t: T }) {
  const [saved, setSaved] = useState<string | null>(getStoredDebugToken);
  const [draft, setDraft] = useState("");
  const [visible, setVisible] = useState(false);
  const [dirty, setDirty] = useState(false);
  const save = () => {
    const v = draft.trim();
    if (!v) return;
    setStoredDebugToken(v);
    setSaved(getStoredDebugToken());
    setDraft("");
    setDirty(true);
  };
  const clear = () => {
    setStoredDebugToken(null);
    setSaved(null);
    setDirty(true);
  };
  return (
    <Card aria-labelledby="set-debug">
      <h2 id="set-debug">{t("sectionDebug")}</h2>
      <p className="muted small">{t("debugHelp")}</p>
      <Stack>
        <p style={{ margin: 0 }}>
          <Pill tone={saved ? "ok" : "neutral"}>{saved ? t("debugSaved") : t("debugNone")}</Pill>
          {saved ? <span className="mono small muted"> {saved.slice(0, 4)}…{saved.slice(-4)}</span> : null}
        </p>
        <form
          className="field"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label htmlFor="debug-token">{t("debugToken")}</label>
          <input
            id="debug-token"
            className="input mono"
            type={visible ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("debugTokenPlaceholder")}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <Row>
            <Button type="submit" variant="primary" disabled={!draft.trim()}>
              {t("save")}
            </Button>
            <Button onClick={() => setVisible((v) => !v)} aria-pressed={visible}>
              {visible ? t("hide") : t("show")}
            </Button>
            <Button onClick={clear} disabled={!saved}>
              {t("clear")}
            </Button>
          </Row>
        </form>
        {dirty ? (
          <div className="banner banner-info" role="status">
            <p className="banner-body" style={{ flex: 1 }}>
              {t("reloadToApply")}
            </p>
            <Button onClick={() => window.location.reload()}>{t("reloadNow")}</Button>
          </div>
        ) : null}
      </Stack>
    </Card>
  );
}

function availabilityLabel(a: OnDeviceAvailability | null, t: T): [string, "ok" | "warn" | "bad" | "neutral"] {
  switch (a) {
    case null:
      return [t("odChecking"), "neutral"];
    case "available":
      return [t("odAvailable"), "ok"];
    case "downloadable":
      return [t("odDownloadable"), "warn"];
    case "downloading":
      return [t("odDownloading"), "warn"];
    case "unavailable":
      return [t("odUnavailable"), "bad"];
    default:
      return [t("odUnsupported"), "bad"];
  }
}

function AiCard({ t }: { t: T }) {
  const status = useFirebaseStatus();
  const online = useOnline();
  const { lang } = useLang();
  const [availability, setAvailability] = useState<OnDeviceAvailability | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<GenerateResult | null>(null);

  const check = useCallback(async () => {
    setAvailability(null);
    setAvailability(await getOnDeviceAvailability(true));
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  // Must run inside the click handler (user gesture) for Chrome to allow the download.
  const download = async () => {
    setProgress(0);
    const a = await downloadOnDeviceModel((p) => setProgress(p));
    setProgress(null);
    setAvailability(a);
  };

  const runTest = async () => {
    setTesting(true);
    setResult(null);
    const r = await generate("status_extract", t("testPrompt"), { maxOutputTokens: 16, timeoutMs: 30_000 });
    setResult(r);
    setTesting(false);
  };

  const [odLabel, odTone] = availabilityLabel(availability, t);
  const cloud = online && isCloudAvailable();
  void status; // re-render on Firebase status changes
  void lang;

  return (
    <Card aria-labelledby="set-ai">
      <h2 id="set-ai">{t("sectionAi")}</h2>
      <Stack>
        <dl className="kv">
          <dt>{t("onDevice")}</dt>
          <dd>
            <Pill tone={odTone}>{odLabel}</Pill>
          </dd>
          <dt>{t("cloudAi")}</dt>
          <dd>
            <Pill tone={cloud ? "ok" : "warn"}>{cloud ? t("cloudReady") : t("cloudNotReady")}</Pill>
          </dd>
          <dt>{t("routing")}</dt>
          <dd className="small">{t("routingBody")}</dd>
        </dl>
        {progress !== null ? (
          <div className="stack" style={{ gap: 6 }}>
            <span className="small">{t("downloading", { pct: Math.round(progress * 100) })}</span>
            <Progress value={progress} label={t("download")} />
          </div>
        ) : null}
        <Row>
          {availability === "downloadable" || availability === "downloading" ? (
            <Button variant="primary" onClick={() => void download()} disabled={progress !== null}>
              {t("download")}
            </Button>
          ) : null}
          <Button onClick={() => void check()}>{t("recheck")}</Button>
          <Button onClick={() => void runTest()} disabled={testing}>
            {testing ? t("testRunning") : t("test")}
          </Button>
        </Row>
        {result ? (
          <div className="banner banner-info" role="status" aria-live="polite">
            <div style={{ flex: 1 }}>
              {result.source === "none" ? (
                <p className="banner-body">
                  {t("testNone")}
                  {result.error ? <span className="small mono muted"> ({result.error.kind})</span> : null}
                </p>
              ) : (
                <p className="banner-body">
                  {t("testResult")}: <span className="mono">{result.text.trim().slice(0, 80)}</span>{" "}
                  <SourceBadge source={result.source} />
                </p>
              )}
            </div>
          </div>
        ) : null}
        {availability !== "available" ? <p className="small muted">{t("odHelp")}</p> : null}
      </Stack>
    </Card>
  );
}

export default function SettingsPage() {
  const t = useT(settingsMessages);
  return (
    <>
      <PageHeader title={t("title")} />
      <GeneralCard t={t} />
      <ConnectionCard t={t} />
      <AiCard t={t} />
      <CloudCard t={t} />
      <DebugTokenCard t={t} />
    </>
  );
}
