/**
 * Announcement digest + translation (online features, PREFER_IN_CLOUD).
 *
 * Digest: paste long announcement(s) -> digest prompt -> at most 3 validated lines + links that appear verbatim
 * in the text. Links are also extracted locally (no AI), so they show even offline.
 * Translate: a status line, family message or the digest -> chosen language; Iris status codes must survive
 * unchanged. Status codes are also rendered to tr/en locally as a no-AI fallback.
 *
 * Offline, or with Remote Config feature_digest / feature_translate off, the AI parts are disabled with a
 * clear message. Messages are sent by the user through the system SMS composer only.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Lang } from "@iris/core";
import { digestMessages, type DigestMessageKey } from "../../i18n/digest.ts";
import { useLang, useT, type TFn } from "../../i18n/index.ts";
import { Button, Card, CloudUnavailable, PageHeader, Row, SourceBadge, Stack } from "../../ui/index.ts";
import { useOnline } from "../../hooks/useOnline.ts";
import { useCloudAvailable } from "../../hooks/useCloud.ts";
import { useRemoteConfig } from "../../hooks/useRemoteConfig.ts";
import { getOnDeviceAvailability, type OnDeviceAvailability } from "../../firebase/ai.ts";
import {
  MAX_ANNOUNCEMENT_CHARS,
  MAX_TRANSLATE_CHARS,
  TARGET_LANGUAGES,
  extractLinks,
  OTHER_LANGUAGE,
  customTarget,
  findTarget,
  mergeLinks,
  statusCodesIn,
  type ExtractedLink,
} from "./logic.ts";
import { OFFLINE_STATUS_LANGS, statusLinesIn } from "./statusI18n.ts";
import { runDigest, runTranslate, type DigestRun, type RunFailure, type TranslateRun } from "./run.ts";
import "./digest.css";

type T = TFn<DigestMessageKey>;

function errorKey(kind: RunFailure["kind"]): DigestMessageKey {
  switch (kind) {
    case "no-ai":
    case "on-device-unavailable":
      return "errNoAi";
    case "cloud-unavailable":
      return "errCloud";
    case "timeout":
      return "errTimeout";
    case "blocked":
      return "errBlocked";
    case "invalid-output":
      return "errInvalid";
    case "aborted":
      return "errAborted";
    default:
      return "errFailed";
  }
}

function useDeviceAvailability(): OnDeviceAvailability {
  const [value, setValue] = useState<OnDeviceAvailability>("unsupported");
  useEffect(() => {
    let alive = true;
    void getOnDeviceAvailability().then((v) => alive && setValue(v));
    return () => {
      alive = false;
    };
  }, []);
  return value;
}

function CopyButton({ text, t }: { text: string; t: T }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const id = setTimeout(() => setState("idle"), 2000);
    return () => clearTimeout(id);
  }, [state]);
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("ok");
    } catch {
      setState("fail");
    }
  };
  return (
    <Button variant="ghost" onClick={onClick} aria-live="polite">
      {state === "ok" ? t("copied") : state === "fail" ? t("copyFailed") : t("copy")}
    </Button>
  );
}

function LinkList({ links, t }: { links: ExtractedLink[]; t: T }) {
  if (links.length === 0) return <p className="muted small">{t("linksNone")}</p>;
  return (
    <ul className="digest-links">
      {links.map((l) => (
        <li key={l.href}>
          <a href={l.href} target="_blank" rel="noopener noreferrer nofollow" dir="ltr">
            {l.text}
          </a>
          <span className="muted small digest-host">{t("linkHost", { host: l.host })}</span>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Digest
// ---------------------------------------------------------------------------------------------------------

function DigestSection({
  t,
  uiLang,
  canRun,
  onTranslate,
}: {
  t: T;
  uiLang: Lang;
  canRun: boolean;
  onTranslate: ((text: string) => void) | null;
}) {
  const [text, setText] = useState("");
  const [source, setSource] = useState("");
  const [outLang, setOutLang] = useState<Lang>(uiLang);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ run: DigestRun; input: string } | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const localLinks = useMemo(() => extractLinks(text), [text]);
  const tooLong = text.length > MAX_ANNOUNCEMENT_CHARS;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const input = text.trim();
    if (!input || busy || !canRun) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setResult(null);
    const run = await runDigest(input, { lang: outLang, source, signal: c.signal });
    if (ctrl.current !== c) return;
    ctrl.current = null;
    setBusy(false);
    setResult({ run, input });
  };

  const cancel = () => {
    ctrl.current?.abort();
    ctrl.current = null;
    setBusy(false);
    setResult(null);
  };

  const run = result?.run;
  const digestText = run?.ok ? run.lines.map((l) => l.text).join("\n") : "";
  const links = run?.ok ? mergeLinks(run.links, extractLinks(result!.input)) : localLinks;

  return (
    <>
      <Card aria-labelledby="digest-h">
        <form className="stack" onSubmit={onSubmit}>
          <h2 id="digest-h">{t("digestHeading")}</h2>
          <div className="field">
            <label htmlFor="digest-text">{t("announcementLabel")}</label>
            <textarea
              id="digest-text"
              className="textarea digest-textarea"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t("announcementPlaceholder")}
              spellCheck={false}
            />
            <p className="muted small">
              {t("chars", { n: text.length })}
              {tooLong ? ` · ${t("announcementTooLong", { max: MAX_ANNOUNCEMENT_CHARS })}` : ""}
            </p>
          </div>
          <div className="field">
            <label htmlFor="digest-source">{t("sourceLabel")}</label>
            <input
              id="digest-source"
              className="input"
              value={source}
              maxLength={80}
              onChange={(e) => setSource(e.target.value)}
              placeholder={t("sourcePlaceholder")}
            />
          </div>
          <div className="field">
            <span className="label" id="digest-lang">
              {t("outputLang")}
            </span>
            <div className="segmented" role="group" aria-labelledby="digest-lang">
              {(["tr", "en"] as const).map((l) => (
                <button key={l} type="button" aria-pressed={outLang === l} onClick={() => setOutLang(l)}>
                  {l === "tr" ? "Türkçe" : "English"}
                </button>
              ))}
            </div>
          </div>
          <p className="muted small">{t("pasteHint")}</p>
          <Row>
            <Button type="submit" variant="primary" size="lg" disabled={!canRun || busy || !text.trim()}>
              {busy ? t("summarising") : t("summarise")}
            </Button>
            {busy ? <Button onClick={cancel}>{t("cancel")}</Button> : null}
            {!busy && (text || result) ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setText("");
                  setSource("");
                  setResult(null);
                }}
              >
                {t("clear")}
              </Button>
            ) : null}
          </Row>
        </form>
      </Card>

      {run && !run.ok ? (
        <Card role="alert" className="digest-error">
          <p>{t(errorKey(run.kind))}</p>
        </Card>
      ) : null}

      {run?.ok ? (
        <Card aria-labelledby="digest-result-h" aria-live="polite">
          <Stack>
            <div className="page-header digest-result-head">
              <h2 id="digest-result-h">{t("resultHeading")}</h2>
              <SourceBadge source={run.source} />
            </div>
            <ol className="digest-lines" lang={outLang}>
              {run.lines.map((l, i) => (
                <li key={i} className={l.unknownNumbers.length ? "is-unverified" : undefined}>
                  <span>{l.text}</span>
                  {l.unknownNumbers.length ? (
                    <span className="digest-warn small">{t("lineUnverified", { nums: l.unknownNumbers.join(", ") })}</span>
                  ) : null}
                </li>
              ))}
            </ol>
            <p className="muted small">{t("resultNote")}</p>
            <Row>
              <CopyButton text={digestText} t={t} />
              {onTranslate ? <Button onClick={() => onTranslate(digestText)}>{t("translateThis")}</Button> : null}
            </Row>
            <details className="digest-details">
              <summary>{t("showOriginal")}</summary>
              <pre className="digest-original">{result!.input}</pre>
            </details>
          </Stack>
        </Card>
      ) : null}

      {text.trim() || run?.ok ? (
        <Card aria-labelledby="digest-links-h">
          <h2 id="digest-links-h">{t("linksHeading")}</h2>
          <LinkList links={links} t={t} />
          {run?.ok && run.droppedLinks > 0 ? <p className="muted small">{t("linksDropped", { n: run.droppedLinks })}</p> : null}
          {!run?.ok && links.length > 0 ? <p className="muted small">{t("linksFromText")}</p> : null}
        </Card>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Translate
// ---------------------------------------------------------------------------------------------------------

function TranslateSection({
  t,
  uiLang,
  canRun,
  text,
  setText,
}: {
  t: T;
  uiLang: Lang;
  canRun: boolean;
  text: string;
  setText: (s: string) => void;
}) {
  const [target, setTarget] = useState<string>(uiLang === "tr" ? "en" : "tr");
  const [busy, setBusy] = useState(false);
  const [run, setRun] = useState<TranslateRun | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const [otherName, setOtherName] = useState("");
  const targetLang = target === OTHER_LANGUAGE ? customTarget(otherName) : findTarget(target);
  const hasCodes = useMemo(() => statusCodesIn(text).length > 0, [text]);
  const readable = useMemo(() => (hasCodes ? statusLinesIn(text, target) : []), [hasCodes, text, target]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const input = text.trim();
    if (!input || busy || !canRun) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setRun(null);
    const r = await runTranslate(input, { target: targetLang, signal: c.signal });
    if (ctrl.current !== c) return;
    ctrl.current = null;
    setBusy(false);
    setRun(r);
  };

  const cancel = () => {
    ctrl.current?.abort();
    ctrl.current = null;
    setBusy(false);
    setRun(null);
  };

  return (
    <>
      <Card aria-labelledby="translate-h" id="translate">
        <form className="stack" onSubmit={onSubmit}>
          <h2 id="translate-h">{t("translateHeading")}</h2>
          <p className="muted">{t("translateIntro")}</p>
          <div className="field">
            <label htmlFor="translate-text">{t("translateLabel")}</label>
            <textarea
              id="translate-text"
              className="textarea"
              value={text}
              maxLength={MAX_TRANSLATE_CHARS}
              onChange={(e) => {
                setText(e.target.value);
                setRun(null);
              }}
              placeholder={t("translatePlaceholder")}
            />
            <p className="muted small">{t("chars", { n: text.length })}</p>
          </div>
          <div className="field">
            <label htmlFor="translate-target">{t("targetLang")}</label>
            <select
              id="translate-target"
              className="select"
              value={target}
              onChange={(e) => {
                setTarget(e.target.value);
                setRun(null);
              }}
            >
              {TARGET_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
              <option value={OTHER_LANGUAGE}>{t("otherLanguage")}</option>
            </select>
            <p className="muted small">{t("offlineLangs", { n: OFFLINE_STATUS_LANGS.size })}</p>
          </div>
          {target === OTHER_LANGUAGE ? (
            <div className="field">
              <label htmlFor="translate-other">{t("otherLanguageName")}</label>
              <input
                id="translate-other"
                className="input"
                value={otherName}
                maxLength={40}
                onChange={(e) => {
                  setOtherName(e.target.value);
                  setRun(null);
                }}
                placeholder={t("otherLanguagePlaceholder")}
              />
            </div>
          ) : null}
          <Row>
            <Button type="submit" variant="primary" size="lg" disabled={!canRun || busy || !text.trim()}>
              {busy ? t("translating") : t("translate")}
            </Button>
            {busy ? <Button onClick={cancel}>{t("cancel")}</Button> : null}
          </Row>
        </form>
      </Card>

      {readable.length > 0 ? (
        <Card aria-labelledby="readable-h">
          <Stack>
            <div className="page-header digest-result-head">
              <h2 id="readable-h">{t("readableHeading")}</h2>
              <SourceBadge source="rules" />
            </div>
            <ul className="digest-lines" lang={target} dir={targetLang.rtl ? "rtl" : "ltr"}>
              {readable.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
            <p className="muted small">{t("readableHint")}</p>
          </Stack>
        </Card>
      ) : null}

      {run && !run.ok ? (
        <Card role="alert" className="digest-error">
          <p>{t(errorKey(run.kind))}</p>
        </Card>
      ) : null}

      {run?.ok ? (
        <Card aria-labelledby="translation-h" aria-live="polite">
          <Stack>
            <div className="page-header digest-result-head">
              <h2 id="translation-h">{t("translationHeading")}</h2>
              <SourceBadge source={run.source} />
            </div>
            <p className="digest-translation" lang={targetLang.code} dir={targetLang.rtl ? "rtl" : "ltr"}>
              {run.text}
            </p>
            {hasCodes ? (
              run.missingCodes.length ? (
                <p className="digest-warn" role="alert">
                  {t("codesChanged")}
                  {run.missingCodes.map((c) => (
                    <code key={c} className="digest-code" dir="ltr">
                      {c}
                    </code>
                  ))}
                </p>
              ) : (
                <p className="muted small">{t("codesKept")}</p>
              )
            ) : null}
            <Row>
              <CopyButton text={run.text} t={t} />
              <a className="btn" href={`sms:?&body=${encodeURIComponent(run.text)}`}>
                {t("sendSms")}
              </a>
            </Row>
            <p className="muted small">{t("smsHint")}</p>
          </Stack>
        </Card>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------------------

export default function DigestPage() {
  const t = useT(digestMessages);
  const { lang } = useLang();
  const online = useOnline();
  const cloud = useCloudAvailable();
  const device = useDeviceAvailability();
  const rc = useRemoteConfig();
  const [translateText, setTranslateText] = useState("");

  const digestOn = rc.feature_digest !== false;
  const translateOn = rc.feature_translate !== false;
  const deviceReady = device === "available";
  // Online features: need a connection, and a model (cloud preferred, on-device as hybrid fallback).
  const canRun = online && (cloud || deviceReady);

  const sendToTranslate = (text: string) => {
    setTranslateText(text.slice(0, MAX_TRANSLATE_CHARS));
    requestAnimationFrame(() => {
      const el = document.getElementById("translate-text");
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      (el as HTMLTextAreaElement | null)?.focus();
    });
  };

  return (
    <>
      <PageHeader title={t("title")} />
      <Stack>
        <p className="muted digest-intro">{t("intro")}</p>

        {!digestOn && !translateOn ? (
          <Card>
            <h2>{t("featureOffTitle")}</h2>
            <p className="muted">{t("bothOff")}</p>
          </Card>
        ) : (
          <>
            {!online ? (
              <div className="banner banner-info" role="status">
                <div>
                  <p className="banner-title">{t("offlineTitle")}</p>
                  <p className="banner-body">{t("offlineBody")}</p>
                </div>
              </div>
            ) : !cloud ? (
              <CloudUnavailable>{deviceReady ? t("cloudOffBody") : t("cloudOffNoDevice")}</CloudUnavailable>
            ) : null}

            {digestOn ? (
              <DigestSection t={t} uiLang={lang} canRun={canRun} onTranslate={translateOn ? sendToTranslate : null} />
            ) : (
              <Card>
                <h2>{t("featureOffTitle")}</h2>
                <p className="muted">{t("digestOff")}</p>
              </Card>
            )}

            {translateOn ? (
              <TranslateSection t={t} uiLang={lang} canRun={canRun} text={translateText} setText={setTranslateText} />
            ) : (
              <Card>
                <h2>{t("featureOffTitle")}</h2>
                <p className="muted">{t("translateOff")}</p>
              </Card>
            )}

            <p className="muted small">{t("notAffiliated")}</p>
          </>
        )}
      </Stack>
    </>
  );
}
