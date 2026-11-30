/**
 * Volunteer desk (docs/PLAN.md section 6): import -> triage (on-device first, cloud only with consent,
 * rules fallback) -> filter / sort / correct -> export locally.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { parseMessagesInput, type MessagesFormat, type TriageInput, type TriageItem, type TriageLabel } from "@iris/core";
import { deskMessages } from "../../i18n/desk.ts";
import { useT } from "../../i18n/index.ts";
import { Button, Card, CloudUnavailable, PageHeader, Progress, Row, SourceBadge, Stack } from "../../ui/index.ts";
import { downloadOnDeviceModel, getOnDeviceAvailability, type OnDeviceAvailability } from "../../firebase/ai.ts";
import { useCloudAvailable } from "../../hooks/useCloud.ts";
import { useRemoteConfig } from "../../hooks/useRemoteConfig.ts";
import { DEMO_MESSAGES } from "./demoMessages.ts";
import { downloadText, toCsv, toJson, type DeskRow } from "./exportFile.ts";
import { applyGroupEdits, groupsToCsv, incidentGroups, type GroupEdit } from "./groups.ts";
import {
  countBy,
  LABEL_ORDER,
  labelRank,
  planTriage,
  runTriage,
  type DeskEngine,
  type TriageProgress,
  type TriageRunResult,
} from "./triage.ts";
import "./desk.css";

type FormatChoice = "auto" | MessagesFormat;
type ImportedFormat = MessagesFormat | "demo";
type SortKey = "urgency" | "order" | "people" | "group";
type Filter = "all" | TriageLabel;

interface Imported {
  messages: TriageInput[];
  format: ImportedFormat;
  skipped: number;
  truncated: boolean;
}

const MAX_MESSAGES = 1000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const PAGE_SIZE = 100;

export default function DeskPage() {
  const t = useT(deskMessages);
  const rc = useRemoteConfig();
  const cloudOk = useCloudAvailable();
  const threshold = Number(rc.triage_cloud_batch_threshold) || 200;

  // Import
  const [text, setText] = useState("");
  const [format, setFormat] = useState<FormatChoice>("auto");
  const [imported, setImported] = useState<Imported | null>(null);
  const [fileError, setFileError] = useState(false);

  // Engine
  const [device, setDevice] = useState<OnDeviceAvailability>("unsupported");
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [consent, setConsent] = useState(false);
  const [askConsent, setAskConsent] = useState(false);

  // Run
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<TriageProgress | null>(null);
  const [items, setItems] = useState<TriageItem[]>([]);
  const [result, setResult] = useState<TriageRunResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Results view
  const [overrides, setOverrides] = useState<Record<string, TriageLabel>>({});
  const [groupEdits, setGroupEdits] = useState<GroupEdit[]>([]);
  /** Row whose "Merge into…" picker is open, and the chosen target. */
  const [merging, setMerging] = useState<{ id: string; into: string } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("urgency");
  const [desc, setDesc] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let alive = true;
    void getOnDeviceAvailability(true).then((a) => alive && setDevice(a));
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, []);

  const messages = imported?.messages ?? [];
  const plan = planTriage(messages.length, device, cloudOk, threshold);

  const resetResults = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
    setItems([]);
    setResult(null);
    setProgress(null);
    setOverrides({});
    setGroupEdits([]);
    setMerging(null);
    setExpanded(new Set());
    setLimit(PAGE_SIZE);
    setAskConsent(false);
  };

  const doImport = (input: string) => {
    resetResults();
    const parsed = parseMessagesInput(input, { format, maxMessages: MAX_MESSAGES });
    setImported({ messages: parsed.messages, format: parsed.format, skipped: parsed.skipped, truncated: parsed.truncated });
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    setFileError(false);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setFileError(true);
      return;
    }
    try {
      const content = await file.text();
      setText(content);
      doImport(content);
    } catch {
      setFileError(true);
    }
  };

  const loadDemo = () => {
    resetResults();
    setText("");
    setImported({ messages: DEMO_MESSAGES.map((m) => ({ ...m })), format: "demo", skipped: 0, truncated: false });
  };

  const clearAll = () => {
    resetResults();
    setText("");
    setImported(null);
    setFileError(false);
  };

  const prepareModel = async () => {
    setDownloadPct(0);
    const a = await downloadOnDeviceModel((p) => setDownloadPct(p));
    setDevice(a);
    setDownloadPct(null);
  };

  const start = useCallback(
    async (engine: DeskEngine) => {
      if (messages.length === 0) return;
      setAskConsent(false);
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setRunning(true);
      setResult(null);
      setItems([]);
      setOverrides({});
      setGroupEdits([]);
      setMerging(null);
      setProgress({ doneMessages: 0, totalMessages: messages.length, doneBatches: 0, totalBatches: 1 });
      try {
        const res = await runTriage(messages, engine, {
          signal: ctrl.signal,
          onProgress: (p) => abortRef.current === ctrl && setProgress(p),
          onPartial: (partial) => abortRef.current === ctrl && setItems(partial),
        });
        if (abortRef.current === ctrl) {
          setItems(res.items);
          setResult(res);
        }
      } finally {
        if (abortRef.current === ctrl) setRunning(false);
      }
    },
    [messages],
  );

  const onRun = () => {
    if (plan.cloudOffer && !consent) {
      setAskConsent(true);
      return;
    }
    void start(plan.cloudOffer && consent ? "cloud" : plan.engine);
  };

  // ---------------------------------------------------------------------------------------------------
  // Rows, filtering, sorting
  // ---------------------------------------------------------------------------------------------------

  const rows: DeskRow[] = useMemo(() => {
    const meta = new Map(messages.map((m, i) => [m.id, { index: i + 1, sender: m.sender, time: m.time }]));
    return applyGroupEdits(items, groupEdits, overrides).map((it, i) => {
      const m = meta.get(it.id);
      const volunteerLabel = overrides[it.id];
      return {
        ...it,
        index: m?.index ?? i + 1,
        ...(m?.sender ? { sender: m.sender } : {}),
        ...(m?.time ? { time: m.time } : {}),
        ...(volunteerLabel && volunteerLabel !== it.label ? { volunteerLabel } : {}),
      };
    });
  }, [items, messages, overrides, groupEdits]);

  const effLabel = (r: DeskRow): TriageLabel => r.volunteerLabel ?? r.label;
  const indexById = useMemo(() => new Map(rows.map((r) => [r.id, r.index])), [rows]);
  const groupSize = useMemo(() => countBy(rows.flatMap((r) => (r.groupId ? [r.groupId] : []))), [rows]);
  const labelCounts = useMemo(() => countBy(rows.map(effLabel)), [rows]);
  const sourceCounts = useMemo(() => countBy(rows.map((r) => r.source)), [rows]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const filtered = rows.filter((r) => {
      if (filter !== "all" && effLabel(r) !== filter) return false;
      if (!q) return true;
      return [r.text, r.address ?? "", r.sender ?? "", r.summary ?? ""].some((s) => s.toLocaleLowerCase().includes(q));
    });
    const cmp = (a: DeskRow, b: DeskRow): number => {
      switch (sort) {
        case "urgency":
          return labelRank(effLabel(a)) - labelRank(effLabel(b)) || (b.people ?? -1) - (a.people ?? -1) || a.index - b.index;
        case "people":
          return (b.people ?? -1) - (a.people ?? -1) || a.index - b.index;
        case "group": {
          const ga = indexById.get(a.groupId ?? a.id) ?? a.index;
          const gb = indexById.get(b.groupId ?? b.id) ?? b.index;
          return ga - gb || a.index - b.index;
        }
        default:
          return a.index - b.index;
      }
    };
    const sorted = filtered.slice().sort(cmp);
    return desc ? sorted.reverse() : sorted;
  }, [rows, filter, query, sort, desc, indexById]);

  /** Incident groups (head + count) for the merge picker and the per-incident export. */
  const groups = useMemo(() => incidentGroups(rows), [rows]);
  const exportGroups = () => downloadText(groupsToCsv(groups), "csv");
  const addGroupEdit = (e: GroupEdit) => {
    setGroupEdits((list) => [...list, e]);
    setMerging(null);
  };

  const exportRows = (kind: "csv" | "json") => downloadText(kind === "csv" ? toCsv(visible) : toJson(visible), kind);

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // ---------------------------------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------------------------------

  const pct = progress && progress.totalMessages > 0 ? progress.doneMessages / progress.totalMessages : 0;
  const deviceReady = device === "available";

  return (
    <>
      <PageHeader title={t("title")} />
      <Card>
        <Stack>
          <p className="desk-note">{t("intro")}</p>
          <p className="desk-note muted small">{t("privacyLocal")}</p>
        </Stack>
      </Card>

      {/* 1. Import */}
      <Card aria-labelledby="desk-import">
        <Stack>
          <h2 id="desk-import">{t("importTitle")}</h2>
          <div className="field">
            <label htmlFor="desk-paste">{t("pasteLabel")}</label>
            <textarea
              id="desk-paste"
              className="textarea desk-textarea"
              value={text}
              placeholder={t("pastePlaceholder")}
              onChange={(e) => setText(e.target.value)}
              disabled={running}
              spellCheck={false}
            />
          </div>
          <Row>
            <div className="field">
              <label htmlFor="desk-format">{t("formatLabel")}</label>
              <select
                id="desk-format"
                className="select"
                value={format}
                onChange={(e) => setFormat(e.target.value as FormatChoice)}
                disabled={running}
              >
                <option value="auto">{t("formatAuto")}</option>
                <option value="whatsapp">{t("formatWhatsapp")}</option>
                <option value="csv">{t("formatCsv")}</option>
                <option value="blocks">{t("formatBlocks")}</option>
                <option value="lines">{t("formatLines")}</option>
              </select>
            </div>
          </Row>
          <Row>
            <Button variant="primary" onClick={() => doImport(text)} disabled={running || text.trim() === ""}>
              {t("importAction")}
            </Button>
            <span className={`btn desk-file${running ? " disabled" : ""}`}>
              {t("chooseFile")}
              <input
                type="file"
                accept=".txt,.csv,.tsv,text/plain,text/csv"
                onChange={(e) => void onFile(e)}
                disabled={running}
                aria-label={t("chooseFile")}
              />
            </span>
            <Button onClick={loadDemo} disabled={running}>
              {t("loadDemo")}
            </Button>
            <Button variant="ghost" onClick={clearAll} disabled={running || (!imported && !text)}>
              {t("clear")}
            </Button>
          </Row>
          {fileError ? (
            <p className="desk-note" role="alert">
              {t("fileError")}
            </p>
          ) : null}
          {imported ? (
            <div role="status" className="stack" style={{ gap: 4 }}>
              <p className="desk-note">
                {imported.messages.length === 0
                  ? t("importedNone")
                  : t("importedSummary", { n: imported.messages.length, format: t(`formatName_${imported.format}`) })}
              </p>
              {imported.skipped > 0 ? <p className="desk-note muted small">{t("importedSkipped", { n: imported.skipped })}</p> : null}
              {imported.truncated ? <p className="desk-note muted small">{t("importedTruncated", { n: MAX_MESSAGES })}</p> : null}
              {imported.format === "demo" ? <p className="desk-note muted small">{t("simulatedNote")}</p> : null}
            </div>
          ) : null}
        </Stack>
      </Card>

      {/* 2. Triage */}
      {messages.length > 0 ? (
        <Card aria-labelledby="desk-triage">
          <Stack>
            <h2 id="desk-triage">{t("triageTitle")}</h2>
            <p className="desk-note">{deviceReady ? t("engineOnDevice") : t("engineRules")}</p>
            {deviceReady && messages.length > threshold ? (
              <p className="desk-note muted small">{t("engineOnDeviceLarge", { n: messages.length, limit: threshold })}</p>
            ) : null}
            {!deviceReady ? (
              <Row>
                <span className="muted small">
                  {device === "downloadable"
                    ? t("deviceDownloadable")
                    : device === "downloading"
                      ? t("deviceDownloading")
                      : t("deviceUnsupported")}
                </span>
                {device === "downloadable" || device === "downloading" ? (
                  <Button onClick={() => void prepareModel()} disabled={downloadPct !== null || running}>
                    {t("downloadModel")}
                  </Button>
                ) : null}
              </Row>
            ) : null}
            {downloadPct !== null ? <Progress value={downloadPct} label={t("downloadModel")} /> : null}
            {!deviceReady && !cloudOk ? <CloudUnavailable /> : null}

            {consent ? (
              <Row>
                <span className="muted small">{t("consentGiven")}</span>
                <Button variant="ghost" onClick={() => setConsent(false)} disabled={running}>
                  {t("consentRevoke")}
                </Button>
              </Row>
            ) : null}

            {askConsent && plan.cloudOffer ? (
              <div className="card desk-consent stack" role="alertdialog" aria-labelledby="desk-consent-title" aria-describedby="desk-consent-body">
                <h3 id="desk-consent-title">{t("consentTitle")}</h3>
                <p>
                  {plan.cloudOffer === "large-batch"
                    ? t("consentLarge", { n: messages.length, limit: threshold })
                    : t("consentNoDevice")}
                </p>
                <p id="desk-consent-body">{t("consentPrivacy")}</p>
                <Row>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setConsent(true);
                      void start("cloud");
                    }}
                  >
                    {t("consentAccept")}
                  </Button>
                  {deviceReady ? (
                    <Button onClick={() => void start("on-device")}>{t("consentKeepDevice")}</Button>
                  ) : null}
                  <Button onClick={() => void start("rules")}>{t("consentRules")}</Button>
                </Row>
              </div>
            ) : null}

            <Row>
              {running ? (
                <Button variant="danger" onClick={() => abortRef.current?.abort()}>
                  {t("cancel")}
                </Button>
              ) : (
                <>
                  <Button variant="primary" size="lg" onClick={onRun} disabled={askConsent}>
                    {t("runTriage", { n: messages.length })}
                  </Button>
                  {plan.engine !== "rules" || plan.cloudOffer ? (
                    <Button onClick={() => void start("rules")}>{t("runRules")}</Button>
                  ) : null}
                </>
              )}
            </Row>

            {progress && (running || result) ? (
              <div className="stack" style={{ gap: 6 }} aria-live="polite">
                <Progress value={pct} label={t("progressLabel")} />
                <span className="muted small">
                  {t("progress", {
                    done: progress.doneMessages,
                    total: progress.totalMessages,
                    b: progress.doneBatches,
                    bt: progress.totalBatches,
                  })}
                </span>
              </div>
            ) : null}

            {result ? (
              <div role="status" className="stack" style={{ gap: 4 }}>
                <p className="desk-note">{result.aborted ? t("abortedSummary") : t("doneSummary", { n: result.items.length })}</p>
                {result.fallbackBatches > 0 ? (
                  <p className="desk-note muted small">{t("fallbackNote", { n: result.fallbackBatches })}</p>
                ) : null}
                <p className="desk-note muted small">
                  {t("sourceCounts", {
                    device: sourceCounts["on-device"] ?? 0,
                    cloud: sourceCounts.cloud ?? 0,
                    rules: sourceCounts.rules ?? 0,
                  })}
                </p>
              </div>
            ) : null}
          </Stack>
        </Card>
      ) : null}

      {/* 3. Results */}
      {rows.length > 0 ? (
        <Card aria-labelledby="desk-results">
          <Stack>
            <h2 id="desk-results">{t("resultsTitle")}</h2>

            <div className="desk-chips" role="group" aria-label={t("filterLabel")}>
              <button type="button" className="desk-chip" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
                {t("filterAll")} <span className="desk-chip-count">{rows.length}</span>
              </button>
              {LABEL_ORDER.map((l) => (
                <button
                  key={l}
                  type="button"
                  className="desk-chip"
                  aria-pressed={filter === l}
                  onClick={() => {
                    setFilter(l);
                    setLimit(PAGE_SIZE);
                  }}
                >
                  {t(`label_${l}`)} <span className="desk-chip-count">{labelCounts[l] ?? 0}</span>
                </button>
              ))}
            </div>

            <div className="desk-controls">
              <div className="field">
                <label htmlFor="desk-search">{t("searchLabel")}</label>
                <input
                  id="desk-search"
                  className="input"
                  type="search"
                  value={query}
                  placeholder={t("searchPlaceholder")}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setLimit(PAGE_SIZE);
                  }}
                />
              </div>
              <div className="field">
                <label htmlFor="desk-sort">{t("sortLabel")}</label>
                <select id="desk-sort" className="select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                  <option value="urgency">{t("sortUrgency")}</option>
                  <option value="order">{t("sortOrder")}</option>
                  <option value="people">{t("sortPeople")}</option>
                  <option value="group">{t("sortGroup")}</option>
                </select>
              </div>
              <Button onClick={() => setDesc((d) => !d)} aria-pressed={desc}>
                {desc ? t("sortDesc") : t("sortAsc")}
              </Button>
            </div>

            <span className="muted small" aria-live="polite">
              {t("shown", { shown: Math.min(limit, visible.length), total: rows.length })}
            </span>

            {visible.length === 0 ? <p className="muted">{t("noResults")}</p> : null}
            <ul className="desk-list">
              {visible.slice(0, limit).map((r) => {
                const label = effLabel(r);
                const isOpen = expanded.has(r.id);
                const long = r.text.length > 220;
                const size = r.groupId ? (groupSize[r.groupId] ?? 0) : 0;
                return (
                  <li key={r.id} className="desk-item" data-label={label}>
                    <div className="desk-item-head">
                      <span className="desk-item-index">#{r.index}</span>
                      <span className={`badge desk-label desk-label-${label}`}>{t(`label_${label}`)}</span>
                      <SourceBadge source={r.source} />
                      {r.volunteerLabel ? <span className="badge badge-warn">{t("edited")}</span> : null}
                      {r.groupEdited ? <span className="badge badge-warn">{t("groupEdited")}</span> : null}
                      {r.duplicateOf ? (
                        <span className="badge badge-rules">{t("duplicateOf", { n: indexById.get(r.duplicateOf) ?? r.duplicateOf })}</span>
                      ) : r.groupId === r.id && size > 1 ? (
                        <span className="badge badge-rules">{t("groupOf", { n: size })}</span>
                      ) : null}
                      {r.sender || r.time ? (
                        <span className="desk-item-meta">{[r.sender, r.time].filter(Boolean).join(" · ")}</span>
                      ) : null}
                    </div>
                    {r.summary ? <p className="desk-item-summary">{r.summary}</p> : null}
                    <p className={`desk-item-text${long && !isOpen ? " clamped" : ""}`}>{r.text}</p>
                    {long ? (
                      <button type="button" className="desk-link" onClick={() => toggleExpanded(r.id)} aria-expanded={isOpen}>
                        {isOpen ? t("collapse") : t("expand")}
                      </button>
                    ) : null}
                    {r.address || r.people !== undefined ? (
                      <dl className="desk-facts">
                        {r.address ? (
                          <div>
                            <dt>{t("address")}</dt>
                            <dd>{r.address}</dd>
                          </div>
                        ) : null}
                        {r.people !== undefined ? (
                          <div>
                            <dt>{t("peopleLabel")}</dt>
                            <dd>{r.people}</dd>
                          </div>
                        ) : null}
                      </dl>
                    ) : null}
                    {merging?.id === r.id ? (
                      <Row style={{ alignItems: "flex-end" }}>
                        {(() => {
                          const ownHead = r.groupId ?? r.id;
                          const targets = groups.filter((g) => g.head.id !== ownHead);
                          if (targets.length === 0) return <span className="muted small">{t("mergeNone")}</span>;
                          const chosen = targets.some((g) => g.head.id === merging.into) ? merging.into : targets[0]!.head.id;
                          return (
                            <>
                              <div className="field">
                                <label htmlFor={`desk-merge-${r.id}`}>{t("mergeTarget", { n: r.index })}</label>
                                <select
                                  id={`desk-merge-${r.id}`}
                                  className="select"
                                  value={chosen}
                                  onChange={(e) => setMerging({ id: r.id, into: e.target.value })}
                                >
                                  {targets.map((g) => (
                                    <option key={g.head.id} value={g.head.id}>
                                      {`#${g.head.index} ${t(`label_${g.label}`)} (${g.count}): ${g.head.text.slice(0, 60)}`}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <Button variant="primary" onClick={() => addGroupEdit({ op: "merge", id: r.id, into: chosen })}>
                                {t("mergeConfirm")}
                              </Button>
                            </>
                          );
                        })()}
                        <Button variant="ghost" onClick={() => setMerging(null)}>
                          {t("mergeCancel")}
                        </Button>
                      </Row>
                    ) : null}
                    <div className="desk-item-foot">
                      <Row>
                        <Button
                          variant="ghost"
                          disabled={running}
                          aria-label={`${t("mergeInto")} #${r.index}`}
                          onClick={() => setMerging({ id: r.id, into: "" })}
                        >
                          {t("mergeInto")}
                        </Button>
                        {r.duplicateOf ? (
                          <Button
                            variant="ghost"
                            disabled={running}
                            aria-label={`${t("notDuplicate")} #${r.index}`}
                            onClick={() => addGroupEdit({ op: "separate", id: r.id })}
                          >
                            {t("notDuplicate")}
                          </Button>
                        ) : null}
                      </Row>
                      <select
                        className="select"
                        aria-label={`${t("changeLabel")} #${r.index}`}
                        value={label}
                        disabled={running}
                        onChange={(e) => {
                          const v = e.target.value as TriageLabel;
                          setOverrides((o) => {
                            const next = { ...o };
                            if (v === r.label) delete next[r.id];
                            else next[r.id] = v;
                            return next;
                          });
                        }}
                      >
                        {LABEL_ORDER.map((l) => (
                          <option key={l} value={l}>
                            {t(`label_${l}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </li>
                );
              })}
            </ul>
            {visible.length > limit ? (
              <Button onClick={() => setLimit((n) => n + PAGE_SIZE)}>{t("showMore")}</Button>
            ) : null}

            <div className="stack" style={{ gap: 8 }}>
              <h3 style={{ margin: 0 }}>{t("exportTitle")}</h3>
              <p className="desk-note muted small">{t("exportNote")}</p>
              <Row>
                <Button onClick={() => exportRows("csv")} disabled={running || visible.length === 0}>
                  {t("exportCsv")}
                </Button>
                <Button onClick={() => exportRows("json")} disabled={running || visible.length === 0}>
                  {t("exportJson")}
                </Button>
                <Button onClick={exportGroups} disabled={running || groups.length === 0}>
                  {t("exportGroupsCsv")}
                </Button>
              </Row>
              <p className="desk-note muted small">{t("exportGroupsNote")}</p>
            </div>
          </Stack>
        </Card>
      ) : null}
    </>
  );
}
