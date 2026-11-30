/**
 * Safe-status composer (web).
 * Text or voice -> status_extract (PREFER_ON_DEVICE) -> validator -> editable review form -> deterministic
 * encoder -> one-SMS preview -> the user sends via the system composer / copy / share. The form works
 * on its own when no AI is available. Location is added only when the user presses the button.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  NEEDS_ORDER,
  boardLinkPayload,
  encodeGeohash,
  encodeStatus,
  foldName,
  isoMinuteFromDate,
  type BuildingState,
  type Lang,
  type Need,
  type StatusState,
} from "@iris/core";
import { composeMessages } from "../../i18n/compose.ts";
import { useLang, useT, type TFn } from "../../i18n/index.ts";
import { Button, Card, PageHeader, Progress, QrSvg, Row, SourceBadge, Stack, type BadgeSource } from "../../ui/index.ts";
import { getOnDeviceAvailability, isCloudAvailable, type OnDeviceAvailability } from "../../firebase/ai.ts";
import { readLocal, writeLocal } from "../../firebase/storage.ts";
import { useCloudAvailable } from "../../hooks/useCloud.ts";
import { useRemoteConfig } from "../../hooks/useRemoteConfig.ts";
import { SMS_TARGET_LANGUAGES, translateHumanLine, type TranslateLineOutcome } from "./translateLine.ts";
import { EMPTY_DRAFT, draftToFields, extractStatus, type Draft } from "./extract.ts";
import { useSpeechInput } from "./speech.ts";
import { buildFittingSmsWithExtra, canShare, copyText, humanLine, shareText, smsHref } from "./sms.ts";
import "./compose.css";

type ComposeKey = keyof (typeof composeMessages)["tr"] & string;
type T = TFn<ComposeKey>;

const NAME_KEY = "iris.compose.name";
const STATE_ORDER: StatusState[] = ["S", "H", "T", "I", "U"];
const BUILDINGS: BuildingState[] = [0, 1, 2, 3];

function nowMinute(): string {
  return isoMinuteFromDate(new Date());
}

type AiStatus = "checking" | "device" | "cloud" | "downloadable" | "none";

function useAiStatus(): AiStatus {
  const cloud = useCloudAvailable();
  const [device, setDevice] = useState<OnDeviceAvailability | null>(null);
  useEffect(() => {
    let alive = true;
    getOnDeviceAvailability(true)
      .then((v) => alive && setDevice(v))
      .catch(() => alive && setDevice("unavailable"));
    return () => {
      alive = false;
    };
  }, []);
  if (device === null) return "checking";
  if (device === "available") return "device";
  if (cloud && isCloudAvailable()) return "cloud";
  if (device === "downloadable" || device === "downloading") return "downloadable";
  return "none";
}

// ------------------------------------------------------------------------------------------------
// Small form controls
// ------------------------------------------------------------------------------------------------

function Stepper(props: {
  id: string;
  label: string;
  hint: string;
  value: number | null;
  max: number;
  onChange: (v: number | null) => void;
  t: T;
}) {
  const { id, label, hint, value, max, onChange, t } = props;
  return (
    <fieldset className="cmp-group" aria-describedby={`${id}-hint`}>
      <legend>{label}</legend>
      <div className="cmp-stepper">
        <Button
          aria-label={`${label}: ${t("decrease")}`}
          disabled={value === 0}
          onClick={() => onChange(value === null ? 0 : Math.max(0, value - 1))}
        >
          −
        </Button>
        <output className="cmp-stepper-value" id={id} aria-live="polite">
          {value === null ? "—" : value}
        </output>
        <Button
          aria-label={`${label}: ${t("increase")}`}
          disabled={value === max}
          onClick={() => onChange(value === null ? 1 : Math.min(max, value + 1))}
        >
          +
        </Button>
        <button type="button" className="cmp-chip" aria-pressed={value === null} onClick={() => onChange(null)}>
          {t("unknown")}
        </button>
      </div>
      <p className="cmp-hint" id={`${id}-hint`}>
        {hint}
      </p>
    </fieldset>
  );
}

// ------------------------------------------------------------------------------------------------
// Page
// ------------------------------------------------------------------------------------------------

export default function ComposePage() {
  const t: T = useT(composeMessages);
  const { lang } = useLang();
  const ai = useAiStatus();
  const rc = useRemoteConfig();
  const cloudOnline = useCloudAvailable();

  const [message, setMessage] = useState("");
  const [draft, setDraft] = useState<Draft>(() => ({ ...EMPTY_DRAFT, name: readLocal(NAME_KEY) ?? "" }));
  const [source, setSource] = useState<BadgeSource>("none");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const [geohash, setGeohash] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [lineLang, setLineLang] = useState<Lang>(lang);
  const [now, setNow] = useState(nowMinute);
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const [extraLang, setExtraLang] = useState<string>(lang === "tr" ? "en" : "tr");
  const [extra, setExtra] = useState<Extract<TranslateLineOutcome, { ok: true }> | null>(null);
  const [extraBusy, setExtraBusy] = useState(false);
  const [extraError, setExtraError] = useState<"failed" | "not-sms-safe" | null>(null);
  const [showQr, setShowQr] = useState(false);
  const extraAbort = useRef<AbortController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reviewRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => setLineLang(lang), [lang]);

  // Keep the code's time at the current minute while the page is open.
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowMinute()), 20_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      extraAbort.current?.abort();
    },
    [],
  );

  const update = useCallback(<K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setCopied(null);
  }, []);

  const setName = (v: string) => {
    update("name", v);
    writeLocal(NAME_KEY, v.trim() ? v : null);
  };

  const toggleNeed = (n: Need) => {
    setDraft((d) => {
      const has = d.needs.includes(n);
      const next = has ? d.needs.filter((x) => x !== n) : [...d.needs, n];
      return { ...d, needs: NEEDS_ORDER.filter((x) => next.includes(x)) };
    });
    setCopied(null);
  };

  // ---- voice -------------------------------------------------------------------------------------
  const speech = useSpeechInput(lang, (chunk) => setMessage((m) => (m.trim() ? `${m.trimEnd()} ${chunk}` : chunk)));
  const speechError =
    speech.error === "denied"
      ? t("voiceDenied")
      : speech.error === "network"
        ? t("voiceNetwork")
        : speech.error === "no-speech"
          ? t("voiceNoSpeech")
          : speech.error === "failed"
            ? t("voiceFailed")
            : null;

  // ---- AI extraction ------------------------------------------------------------------------------
  const focusReview = () => window.setTimeout(() => reviewRef.current?.focus(), 0);

  const runExtract = async () => {
    if (!message.trim()) {
      setNotice({ tone: "warn", text: t("emptyMessage") });
      return;
    }
    if (speech.listening) speech.stop();
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setNotice(null);
    try {
      const out = await extractStatus(message, lang, nowMinute(), ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (out.ok) {
        setDraft((d) => ({
          ...EMPTY_DRAFT,
          ...out.draft,
          // Never overwrite a name the user typed with a model guess.
          name: d.name.trim() ? d.name : (out.draft.name ?? ""),
        }));
        setSource(out.source);
        setNotice({ tone: out.partial ? "warn" : "ok", text: out.partial ? t("aiPartial") : t("aiFilled") });
      } else if (out.reason !== "aborted") {
        setSource("none");
        setNotice({ tone: "warn", text: out.reason === "no-ai" ? t("aiUnavailable") : t("aiFailed") });
      }
      focusReview();
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
      setBusy(false);
    }
  };

  const cancelExtract = () => abortRef.current?.abort();

  const startManual = () => {
    setSource("none");
    setNotice(null);
    focusReview();
  };

  const resetAll = () => {
    abortRef.current?.abort();
    setMessage("");
    setDraft((d) => ({ ...EMPTY_DRAFT, name: d.name }));
    setSource("none");
    setNotice(null);
    setGeohash(null);
    setLocError(null);
    setCopied(null);
    extraAbort.current?.abort();
    setExtra(null);
    setExtraError(null);
    setShowQr(false);
  };

  // ---- location (only on user action) -------------------------------------------------------------
  const addLocation = () => {
    setLocError(null);
    if (!("geolocation" in navigator)) {
      setLocError(t("locationUnsupported"));
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        try {
          setGeohash(encodeGeohash(pos.coords.latitude, pos.coords.longitude, 7));
          setCopied(null);
        } catch {
          setLocError(t("locationFailed"));
        }
      },
      (err) => {
        setLocating(false);
        setLocError(err.code === err.PERMISSION_DENIED ? t("locationDenied") : t("locationFailed"));
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
    );
  };

  // ---- encode + SMS -------------------------------------------------------------------------------
  const built = useMemo(() => {
    const v = draftToFields(draft, now, geohash);
    if (!v) return null;
    if (!v.ok || !v.fields) return { error: v.errors.map((e) => e.message).join("; ") };
    const enc = encodeStatus(v.fields);
    if (!enc.ok) return { error: enc.message };
    const line = humanLine(v.fields, lineLang);
    // A translation is used only while it matches the current line (and is not in the line language itself).
    const extraText = extra && extra.forLine === line && extra.lang !== lineLang ? extra.text : null;
    return { code: enc.code, line, fields: v.fields, ...buildFittingSmsWithExtra(enc.code, line, extraText) };
  }, [draft, now, geohash, lineLang, extra]);

  const ready = built && "code" in built ? built : null;

  /** Hand the prepared status to the family board (local only, read by features/board/store.ts). */
  const rememberSent = () => {
    if (!ready) return;
    try {
      localStorage.setItem("iris.lastStatus", JSON.stringify({ code: ready.code, t: ready.fields.t }));
    } catch {
      /* storage blocked: the board simply has no "my status" row */
    }
  };

  const doCopy = async () => {
    if (!ready) return;
    rememberSent();
    setCopied((await copyText(ready.body)) ? "ok" : "fail");
  };

  const doShare = async () => {
    if (!ready) return;
    rememberSent();
    await shareText(ready.body);
  };

  // ---- optional translated line (online only) -----------------------------------------------------
  const extraTargets = SMS_TARGET_LANGUAGES.filter((l) => l.code !== lineLang);
  const extraTarget = extraTargets.find((l) => l.code === extraLang) ?? extraTargets[0]!;
  const translateAvailable = rc.feature_translate !== false && cloudOnline && isCloudAvailable();
  const extraCurrent = ready && extra && extra.forLine === ready.line && extra.lang !== lineLang ? extra : null;

  const addTranslatedLine = async () => {
    if (!ready) return;
    extraAbort.current?.abort();
    const ctrl = new AbortController();
    extraAbort.current = ctrl;
    setExtraBusy(true);
    setExtraError(null);
    setExtra(null);
    try {
      const out = await translateHumanLine(ready.line, extraTarget, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (out.ok) {
        setExtra(out);
        setCopied(null);
      } else if (out.reason !== "aborted") setExtraError(out.reason);
    } finally {
      if (extraAbort.current === ctrl) extraAbort.current = null;
      setExtraBusy(false);
    }
  };

  const removeTranslatedLine = () => {
    extraAbort.current?.abort();
    setExtra(null);
    setExtraError(null);
    setCopied(null);
  };

  const qrLink = ready ? boardLinkPayload(window.location.origin, ready.code) : "";

  const foldedName = draft.name.trim() ? foldName(draft.name) : "";

  const aiLine =
    ai === "checking"
      ? t("aiChecking")
      : ai === "device"
        ? t("aiReadyDevice")
        : ai === "cloud"
          ? t("aiReadyCloud")
          : ai === "downloadable"
            ? `${t("aiUnavailable")} ${t("aiDownloadHint")}`
            : t("aiUnavailable");
  const aiUsable = ai === "device" || ai === "cloud";

  const stateLabel = (s: StatusState) => t(`state${s}` as ComposeKey);
  const buildingLabel = (b: BuildingState) => t(`building${b}` as ComposeKey);
  const needLabel = (n: Need) => t(`need${n}` as ComposeKey);

  const septets = ready?.length.septets ?? 0;

  return (
    <>
      <PageHeader title={t("title")}>
        <SourceBadge source={source} />
      </PageHeader>
      <p className="muted">{t("intro")}</p>

      {/* 1. Tell us */}
      <Card aria-labelledby="cmp-step1">
        <div className="cmp-step-title">
          <h2 id="cmp-step1">{t("step1")}</h2>
          <span className="muted small">{t("optional")}</span>
        </div>
        <Stack>
          <div className="field">
            <label htmlFor="cmp-message">{t("messageLabel")}</label>
            <textarea
              id="cmp-message"
              className="textarea"
              value={message}
              placeholder={t("messagePlaceholder")}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={1000}
              lang={lang}
            />
            {speech.listening ? (
              <p className="cmp-interim" aria-live="polite">
                {speech.interim || t("voiceListening")}
              </p>
            ) : null}
          </div>
          <Row>
            {speech.supported ? (
              speech.listening ? (
                <Button variant="danger" size="lg" onClick={speech.stop}>
                  {t("voiceStop")}
                </Button>
              ) : (
                <Button size="lg" onClick={speech.start} disabled={busy}>
                  {t("voiceStart")}
                </Button>
              )
            ) : null}
            {busy ? (
              <Button size="lg" onClick={cancelExtract}>
                {t("cancel")}
              </Button>
            ) : (
              <Button variant="primary" size="lg" onClick={runExtract} disabled={!aiUsable || !message.trim()}>
                {t("extract")}
              </Button>
            )}
            <Button variant="ghost" onClick={startManual}>
              {t("manual")}
            </Button>
          </Row>
          <div aria-live="polite" className="stack" style={{ gap: 6 }}>
            {busy ? <p className="cmp-status">{t("extracting")}</p> : null}
            {!speech.supported ? <p className="cmp-hint">{t("voiceUnsupported")}</p> : null}
            {speechError ? <p className="cmp-status cmp-status-warn">{speechError}</p> : null}
            <p className={aiUsable ? "cmp-hint" : "cmp-status cmp-status-warn"}>{aiLine}</p>
            {notice ? <p className={`cmp-status cmp-status-${notice.tone}`}>{notice.text}</p> : null}
          </div>
        </Stack>
      </Card>

      {/* 2. Check */}
      <Card aria-labelledby="cmp-step2">
        <div className="cmp-step-title">
          <h2 id="cmp-step2" ref={reviewRef} tabIndex={-1}>
            {t("step2")}
          </h2>
          <SourceBadge source={source} />
        </div>
        <Stack>
          <fieldset className="cmp-group">
            <legend>{t("stateLabel")}</legend>
            <div className="cmp-states">
              {STATE_ORDER.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="cmp-state"
                  data-state={s}
                  aria-pressed={draft.state === s}
                  onClick={() => update("state", s)}
                >
                  <span className="cmp-state-dot" aria-hidden="true" />
                  {stateLabel(s)}
                </button>
              ))}
            </div>
            {!draft.state ? <p className="cmp-hint">{t("stateRequired")}</p> : null}
          </fieldset>

          <div className="cmp-grid-2">
            <Stepper
              id="cmp-people"
              label={t("peopleLabel")}
              hint={t("peopleHint")}
              value={draft.people}
              max={9}
              onChange={(v) => update("people", v)}
              t={t}
            />
            <Stepper
              id="cmp-injured"
              label={t("injuredLabel")}
              hint={t("injuredHint")}
              value={draft.injured}
              max={9}
              onChange={(v) => update("injured", v)}
              t={t}
            />
          </div>

          <fieldset className="cmp-group">
            <legend>{t("buildingLabel")}</legend>
            <div className="cmp-segmented">
              {BUILDINGS.map((b) => (
                <button
                  key={b}
                  type="button"
                  aria-pressed={draft.building === b}
                  onClick={() => update("building", draft.building === b ? null : b)}
                >
                  {buildingLabel(b)}
                </button>
              ))}
              <button type="button" aria-pressed={draft.building === null} onClick={() => update("building", null)}>
                {t("unknown")}
              </button>
            </div>
          </fieldset>

          <fieldset className="cmp-group">
            <legend>{t("needsLabel")}</legend>
            <div className="cmp-segmented">
              {NEEDS_ORDER.map((n) => (
                <button
                  key={n}
                  type="button"
                  className="cmp-chip"
                  aria-pressed={draft.needs.includes(n)}
                  onClick={() => toggleNeed(n)}
                >
                  {needLabel(n)}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="cmp-group">
            <legend>{t("locationLabel")}</legend>
            <p className="cmp-hint">{t("locationHint")}</p>
            <Row>
              {geohash ? (
                <>
                  <span className="cmp-status cmp-status-ok">{t("locationAdded", { hash: geohash })}</span>
                  <Button onClick={() => setGeohash(null)}>{t("locationRemove")}</Button>
                </>
              ) : (
                <Button onClick={addLocation} disabled={locating}>
                  {locating ? t("locationLocating") : t("locationAdd")}
                </Button>
              )}
            </Row>
            {locError ? (
              <p className="cmp-status cmp-status-warn" aria-live="polite">
                {locError}
              </p>
            ) : null}
          </fieldset>

          <div className="cmp-grid-2">
            <div className="field">
              <label htmlFor="cmp-name">{t("nameLabel")}</label>
              <input
                id="cmp-name"
                className="input"
                value={draft.name}
                placeholder={t("namePlaceholder")}
                onChange={(e) => setName(e.target.value)}
                maxLength={40}
                autoComplete="given-name"
                aria-describedby="cmp-name-hint"
              />
              <p className="cmp-hint" id="cmp-name-hint">
                {foldedName ? t("nameInCode", { name: foldedName }) : t("nameHint")}
              </p>
            </div>
            <fieldset className="cmp-group">
              <legend>{t("lineLangLabel")}</legend>
              <div className="cmp-segmented">
                <button type="button" aria-pressed={lineLang === "tr"} onClick={() => setLineLang("tr")} lang="tr">
                  Türkçe
                </button>
                <button type="button" aria-pressed={lineLang === "en"} onClick={() => setLineLang("en")} lang="en">
                  English
                </button>
              </div>
            </fieldset>
          </div>
        </Stack>
      </Card>

      {/* 3. Send */}
      <Card aria-labelledby="cmp-step3">
        <div className="cmp-step-title">
          <h2 id="cmp-step3">{t("step3")}</h2>
        </div>
        {!built ? (
          <p className="muted">{t("previewEmpty")}</p>
        ) : !ready ? (
          <p className="cmp-status cmp-status-bad">{t("encodeError", { message: ("error" in built ? built.error : undefined) ?? "" })}</p>
        ) : (
          <Stack>
            <div className="field">
              <span className="label">{t("codeLabel")}</span>
              <p className="cmp-code">{ready.code}</p>
            </div>
            <div className="field">
              <span className="label">{t("previewTitle")}</span>
              <p className="cmp-body" aria-label={t("previewTitle")}>
                {ready.body}
              </p>
              <p className="cmp-hint">{t("timeNote", { time: ready.fields.t.replace("T", " ").replace(":00Z", "") })}</p>
            </div>
            <div className={`cmp-meter${ready.length.fits ? "" : " cmp-meter-over"}`}>
              <Progress value={septets / 160} label={t("smsCount", { n: septets })} />
              <span className="small">
                {ready.length.extChars > 0 ? t("smsCountExt", { n: septets }) : t("smsCount", { n: septets })}
              </span>
            </div>
            <p className={ready.shortened || !ready.length.fits ? "cmp-status cmp-status-warn" : "cmp-status cmp-status-ok"}>
              {ready.shortened || !ready.length.fits ? t("smsTooLong") : t("smsFits")}
            </p>
            <div className="cmp-actions">
              <a className="btn btn-primary btn-lg" href={smsHref(ready.body)} onClick={rememberSent}>
                {t("sendSms")}
              </a>
              <Button size="lg" onClick={doCopy}>
                {copied === "ok" ? t("copied") : t("copy")}
              </Button>
              {canShare() ? (
                <Button size="lg" onClick={doShare}>
                  {t("share")}
                </Button>
              ) : null}
              <Button size="lg" aria-expanded={showQr} aria-controls="cmp-qr" onClick={() => setShowQr((v) => !v)}>
                {showQr ? t("qrHide") : t("qrShow")}
              </Button>
            </div>
            {showQr ? (
              <div id="cmp-qr" className="stack" style={{ gap: 8, alignItems: "flex-start" }}>
                <QrSvg text={qrLink} label={t("qrLabel")} />
                <p className="cmp-hint">{t("qrHint")}</p>
                <p className="small mono" style={{ wordBreak: "break-all", margin: 0 }}>
                  {qrLink}
                </p>
              </div>
            ) : null}
            {translateAvailable || extraCurrent ? (
              <fieldset className="cmp-group" aria-describedby="cmp-extra-intro">
                <legend>{t("extraTitle")}</legend>
                <p className="cmp-hint" id="cmp-extra-intro">
                  {t("extraIntro")}
                </p>
                {translateAvailable ? (
                  <Row style={{ alignItems: "flex-end" }}>
                    <div className="field">
                      <label htmlFor="cmp-extra-lang">{t("extraLangLabel")}</label>
                      <select
                        id="cmp-extra-lang"
                        className="input"
                        value={extraTarget.code}
                        onChange={(e) => setExtraLang(e.target.value)}
                        disabled={extraBusy}
                      >
                        {extraTargets.map((l) => (
                          <option key={l.code} value={l.code} lang={l.code}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <Button onClick={addTranslatedLine} disabled={extraBusy}>
                      {extraBusy ? t("extraWorking") : t("extraAdd")}
                    </Button>
                    <SourceBadge source="cloud" />
                  </Row>
                ) : null}
                {extraCurrent ? (
                  <div className="stack" style={{ gap: 6 }} data-testid="cmp-extra-line">
                    <Row style={{ alignItems: "center" }}>
                      <span className="label">
                        {t("extraAdded", { lang: SMS_TARGET_LANGUAGES.find((l) => l.code === extraCurrent.lang)?.label ?? extraCurrent.lang })}
                      </span>
                      <SourceBadge source={extraCurrent.source} />
                    </Row>
                    <p className="cmp-code" lang={extraCurrent.lang}>
                      {extraCurrent.text}
                    </p>
                    {ready.extra === "shortened" ? <p className="cmp-status cmp-status-warn">{t("extraShortened")}</p> : null}
                    {ready.extra === "dropped" ? <p className="cmp-status cmp-status-warn">{t("extraDropped")}</p> : null}
                    <div>
                      <Button variant="ghost" onClick={removeTranslatedLine}>
                        {t("extraRemove")}
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div aria-live="polite">
                  {extraError ? (
                    <p className="cmp-status cmp-status-warn">{extraError === "not-sms-safe" ? t("extraNotSafe") : t("extraFailed")}</p>
                  ) : null}
                </div>
              </fieldset>
            ) : null}
            {copied === "fail" ? <p className="cmp-status cmp-status-warn">{t("copyFailed")}</p> : null}
            <span aria-live="polite" className="visually-hidden">
              {copied === "ok" ? t("copied") : ""}
            </span>
            <p className="cmp-hint">{t("youSend")}</p>
          </Stack>
        )}
        <Row style={{ marginTop: 16 }}>
          <Button variant="ghost" onClick={resetAll}>
            {t("resetAll")}
          </Button>
        </Row>
      </Card>
    </>
  );
}
