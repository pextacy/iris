/**
 * Guide Q&A (offline-first). Flow: medical check -> BM25 top-k -> below threshold "not in the guide — call 112"
 * -> guide_answer (PREFER_ON_DEVICE) -> guardAnswer -> quoted answer + passages with source.
 * Retrieved passages are shown immediately; the model answer replaces nothing, it is added above them once
 * verified. With no AI, the passages alone are the answer (deterministic fallback, "rules" badge).
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { Lang, ScoredHit } from "@iris/core";
import { guideMessages, type GuideMessageKey } from "../../i18n/guide.ts";
import { useLang, useT, type TFn } from "../../i18n/index.ts";
import { Button, Card, PageHeader, Row, SourceBadge, Stack, type BadgeSource } from "../../ui/index.ts";
import { useRemoteConfig } from "../../hooks/useRemoteConfig.ts";
import {
  answerFromHits,
  cleanQuestion,
  explainFromHits,
  retrievalOptions,
  retrieve,
  type AnswerOutcome,
  type ExplainOutcome,
  type RetrievalOutcome,
} from "./answer.ts";
import { useCloudAvailable } from "../../hooks/useCloud.ts";
import { collapseWs, quotedRanges } from "./highlight.ts";
import { BrowseSections, Citation, Highlighted, PassageCard, SourcesList } from "./components.tsx";
import { EXAMPLE_QUESTIONS, getSource } from "./packs.ts";
import { GuidesVersionNotice } from "./VersionNotice.tsx";
import "./guide.css";

type T = TFn<GuideMessageKey>;

interface Asked {
  id: number;
  question: string;
  lang: Lang;
  retrieval: RetrievalOutcome;
  /** null while the model is working (only for retrieval.kind === "hits"). */
  answer: AnswerOutcome | null;
  /** Online-only longer explanation: null = not requested, "loading" while the cloud model works. */
  explain: ExplainOutcome | "loading" | null;
}

function Call112Button({ t }: { t: T }) {
  return (
    <a className="btn btn-danger btn-lg" href="tel:112">
      {t("call112")}
    </a>
  );
}

function badgeFor(asked: Asked | null): BadgeSource {
  if (!asked || asked.retrieval.kind !== "hits" || !asked.answer) return "none";
  const a = asked.answer;
  if (a.kind === "answer" || a.kind === "model-not-in-guide") return a.source;
  // Every other outcome shows the stored passages as-is.
  return "rules";
}

function orderHits(hits: ScoredHit[], cited: readonly string[]): ScoredHit[] {
  if (cited.length === 0) return hits;
  const rank = (h: ScoredHit) => {
    const i = cited.indexOf(h.passage.id);
    return i === -1 ? cited.length : i;
  };
  return [...hits].sort((a, b) => rank(a) - rank(b));
}

function PassageList({ hits, lang, answerText, heading, t }: { hits: ScoredHit[]; lang: Lang; answerText?: string; heading: string; t: T }) {
  return (
    <Card aria-labelledby="guide-passages-h">
      <h2 id="guide-passages-h">{heading}</h2>
      <Stack>
        {hits.map((h) => (
          <PassageCard key={h.passage.id} passage={h.passage} lang={lang} quoteFrom={answerText} />
        ))}
      </Stack>
      <p className="muted small" style={{ marginBottom: 0 }}>
        {t("disclaimer")}
      </p>
    </Card>
  );
}

function AnswerBlock({ asked, hits, onCancel, t }: { asked: Asked; hits: ScoredHit[]; onCancel: () => void; t: T }) {
  const a = asked.answer;
  const passageTexts = useMemo(() => hits.map((h) => collapseWs(h.passage.text)), [hits]);

  if (!a) {
    return (
      <Card aria-busy="true">
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <p role="status" style={{ margin: 0 }}>
            {t("thinking")}
          </p>
          <Button variant="ghost" onClick={onCancel}>
            {t("cancel")}
          </Button>
        </Row>
      </Card>
    );
  }

  if (a.kind === "answer") {
    const ranges = quotedRanges(a.text, passageTexts);
    return (
      <Card aria-labelledby="guide-answer-h">
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="guide-answer-h" style={{ margin: 0 }}>
            {t("answerTitle")}
          </h2>
          <SourceBadge source={a.source} />
        </Row>
        <p className="guide-answer" lang={asked.lang}>
          <Highlighted text={a.text} ranges={ranges} />
        </p>
        <p className="muted small" style={{ marginBottom: 0 }}>
          {t("answerHint")}
        </p>
      </Card>
    );
  }

  if (a.kind === "model-not-in-guide") {
    return (
      <Card className="guide-alert" aria-labelledby="guide-nig-h">
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="guide-nig-h" style={{ margin: 0 }}>
            {t("notInGuideTitle")}
          </h2>
          <SourceBadge source={a.source} />
        </Row>
        <p>{t("modelNotInGuide")}</p>
        <Call112Button t={t} />
      </Card>
    );
  }

  const note =
    a.kind === "no-ai"
      ? t("noAi")
      : a.kind === "unverified"
        ? t("unverified")
        : a.kind === "aborted"
          ? t("cancelled")
          : t("aiError", {
              reason: a.reason === "timeout" ? t("aiReasonTimeout") : a.reason === "blocked" ? t("aiReasonBlocked") : t("aiReasonFailed"),
            });
  return (
    <Card className="guide-note" aria-labelledby="guide-po-h">
      <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h2 id="guide-po-h" style={{ margin: 0 }}>
          {t("passagesOnlyTitle")}
        </h2>
        <SourceBadge source="rules" />
      </Row>
      <p style={{ marginBottom: 0 }}>{note}</p>
    </Card>
  );
}

/**
 * "Longer explanation" (online only). Offered only under a verified, quoted answer; sends only the retrieved
 * passages (fenced) to guide_explain. A reply that fails the answer guard is never shown: the passages are.
 */
function ExplainBlock({
  asked,
  hits,
  canExplain,
  onExplain,
  t,
}: {
  asked: Asked;
  hits: ScoredHit[];
  canExplain: boolean;
  onExplain: () => void;
  t: T;
}) {
  const e = asked.explain;
  const passageTexts = useMemo(() => hits.map((h) => collapseWs(h.passage.text)), [hits]);
  if (e === null) {
    if (!canExplain) return null;
    return (
      <Card aria-labelledby="guide-explain-h">
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="guide-explain-h" style={{ margin: 0 }}>
            {t("explainTitle")}
          </h2>
          <SourceBadge source="cloud" />
        </Row>
        <p className="muted small">{t("explainOffer")}</p>
        <Button onClick={onExplain}>{t("explainAction")}</Button>
      </Card>
    );
  }
  if (e === "loading") {
    return (
      <Card aria-busy="true">
        <p role="status" style={{ margin: 0 }}>
          {t("explainLoading")}
        </p>
      </Card>
    );
  }
  if (e.kind === "explained") {
    const ranges = quotedRanges(e.text, passageTexts);
    const cited = e.citedIds
      .map((id) => hits.find((h) => h.passage.id === id)?.passage)
      .filter((p): p is NonNullable<typeof p> => !!p);
    return (
      <Card aria-labelledby="guide-explain-h">
        <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
          <h2 id="guide-explain-h" style={{ margin: 0 }}>
            {t("explainTitle")}
          </h2>
          <SourceBadge source={e.source} />
        </Row>
        <p className="guide-answer" lang={asked.lang}>
          <Highlighted text={e.text} ranges={ranges} />
        </p>
        {cited.length > 0 ? (
          <div aria-label={t("explainSources")}>
            <p className="label" style={{ margin: "0 0 4px" }}>
              {t("explainSources")}
            </p>
            {cited.map((p) => (
              <div key={p.id} className="small">
                <strong>{p.section}</strong>
                <Citation source={getSource(asked.lang, p.sourceId)} t={t} />
              </div>
            ))}
          </div>
        ) : null}
        <p className="muted small" style={{ marginBottom: 0 }}>
          {t("answerHint")}
        </p>
      </Card>
    );
  }
  const note = e.kind === "unverified" ? t("explainUnverified") : e.kind === "aborted" ? t("cancelled") : t("explainUnavailable");
  return (
    <Card className="guide-note" aria-labelledby="guide-explain-h">
      <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
        <h2 id="guide-explain-h" style={{ margin: 0 }}>
          {t("explainTitle")}
        </h2>
        <SourceBadge source={e.kind === "unverified" ? e.source : "rules"} />
      </Row>
      <p style={{ marginBottom: 0 }}>{note}</p>
    </Card>
  );
}

function Result({
  asked,
  onCancel,
  canExplain,
  onExplain,
  t,
}: {
  asked: Asked;
  onCancel: () => void;
  canExplain: boolean;
  onExplain: () => void;
  t: T;
}) {
  const r = asked.retrieval;

  if (r.kind === "medical") {
    return (
      <>
        <Card className="guide-alert" aria-labelledby="guide-med-h">
          <h2 id="guide-med-h">{t("medicalTitle")}</h2>
          <p>{t("medicalBody")}</p>
          <Call112Button t={t} />
        </Card>
        {r.hits.length > 0 ? (
          <Card>
            <details>
              <summary style={{ cursor: "pointer", fontWeight: 600, minHeight: 44 }}>{t("medicalBrowse")}</summary>
              <Stack style={{ marginTop: 12 }}>
                {r.hits.map((h) => (
                  <PassageCard key={h.passage.id} passage={h.passage} lang={asked.lang} />
                ))}
              </Stack>
            </details>
          </Card>
        ) : null}
      </>
    );
  }

  if (r.kind === "not-in-guide") {
    return (
      <Card className="guide-alert" aria-labelledby="guide-nig-h">
        <h2 id="guide-nig-h">{t("notInGuideTitle")}</h2>
        <p>{t("notInGuideBody")}</p>
        <Call112Button t={t} />
      </Card>
    );
  }

  const a = asked.answer;
  const cited = a?.kind === "answer" ? a.citedIds : [];
  const hits = orderHits(r.hits, cited);
  const heading =
    a?.kind === "model-not-in-guide" ? t("relatedPassages") : t("passagesHeadingCount", { count: hits.length });
  return (
    <>
      <AnswerBlock asked={asked} hits={hits} onCancel={onCancel} t={t} />
      {a?.kind === "answer" ? (
        <ExplainBlock asked={asked} hits={r.hits} canExplain={canExplain} onExplain={onExplain} t={t} />
      ) : null}
      <PassageList hits={hits} lang={asked.lang} answerText={a?.kind === "answer" ? a.text : undefined} heading={heading} t={t} />
    </>
  );
}

export default function GuidePage() {
  const t = useT(guideMessages);
  const { lang: uiLang } = useLang();
  const rc = useRemoteConfig();
  const cloud = useCloudAvailable();

  const [guideLang, setGuideLang] = useState<Lang>(uiLang);
  const [langChosen, setLangChosen] = useState(false);
  const [question, setQuestion] = useState("");
  const [hint, setHint] = useState<string | null>(null);
  const [asked, setAsked] = useState<Asked | null>(null);

  const seq = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  // Follow the UI language until the user picks a guide language explicitly.
  useEffect(() => {
    if (!langChosen) setGuideLang(uiLang);
  }, [uiLang, langChosen]);

  useEffect(() => () => controller.current?.abort(), []);

  const cancel = useCallback(() => controller.current?.abort(), []);

  const ask = useCallback(
    (raw: string, lang: Lang) => {
      const q = cleanQuestion(raw);
      if (!q) {
        setHint(t("emptyQuestion"));
        return;
      }
      setHint(null);
      controller.current?.abort();
      const id = ++seq.current;
      const retrieval = retrieve(q, lang, retrievalOptions(rc));
      setAsked({ id, question: q, lang, retrieval, answer: null, explain: null });
      requestAnimationFrame(() => resultRef.current?.focus());

      if (retrieval.kind !== "hits") return;
      const ac = new AbortController();
      controller.current = ac;
      void answerFromHits(q, lang, retrieval.hits, ac.signal).then((answer) => {
        if (seq.current !== id) return;
        if (controller.current === ac) controller.current = null;
        setAsked((prev) => (prev && prev.id === id ? { ...prev, answer } : prev));
      });
    },
    [rc, t],
  );

  /** Longer explanation over the same retrieved passages (only after a verified answer, online). */
  const explain = useCallback(() => {
    const cur = asked;
    if (!cur || cur.retrieval.kind !== "hits" || cur.answer?.kind !== "answer" || cur.explain !== null) return;
    const hits = cur.retrieval.hits;
    const id = cur.id;
    controller.current?.abort();
    const ac = new AbortController();
    controller.current = ac;
    setAsked((prev) => (prev && prev.id === id ? { ...prev, explain: "loading" } : prev));
    void explainFromHits(cur.question, cur.lang, hits, ac.signal).then((out) => {
      if (controller.current === ac) controller.current = null;
      setAsked((prev) => (prev && prev.id === id ? { ...prev, explain: out } : prev));
    });
  }, [asked]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    ask(question, guideLang);
  };

  const chooseLang = (l: Lang) => {
    setLangChosen(true);
    setGuideLang(l);
  };

  const clear = () => {
    controller.current?.abort();
    seq.current++;
    setQuestion("");
    setAsked(null);
    setHint(null);
  };

  const langOptions: Array<[Lang, string]> = [
    ["tr", t("langTr")],
    ["en", t("langEn")],
  ];

  return (
    <>
      <PageHeader title={t("title")}>
        <SourceBadge source={badgeFor(asked)} />
      </PageHeader>

      <Card className="guide-ask" aria-labelledby="guide-ask-h">
        <h2 id="guide-ask-h" className="visually-hidden">
          {t("questionLabel")}
        </h2>
        <p className="muted" style={{ marginTop: 0 }}>
          {t("intro")}
        </p>
        <GuidesVersionNotice lang={guideLang} />
        <form onSubmit={onSubmit}>
          <Stack>
            <div className="field">
              <span className="label" id="guide-lang-label">
                {t("guideLanguage")}
              </span>
              <div className="segmented" role="group" aria-labelledby="guide-lang-label">
                {langOptions.map(([value, label]) => (
                  <button key={value} type="button" lang={value} aria-pressed={guideLang === value} onClick={() => chooseLang(value)}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="guide-question">{t("questionLabel")}</label>
              <textarea
                id="guide-question"
                className="textarea"
                lang={guideLang}
                value={question}
                maxLength={500}
                placeholder={t("questionPlaceholder")}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    ask(question, guideLang);
                  }
                }}
                aria-describedby={hint ? "guide-hint" : undefined}
              />
              {hint ? (
                <p id="guide-hint" className="small" role="alert" style={{ margin: 0, color: "var(--danger)" }}>
                  {hint}
                </p>
              ) : null}
            </div>
            <Row>
              <Button type="submit" variant="primary" size="lg">
                {t("ask")}
              </Button>
              {question || asked ? (
                <Button variant="ghost" onClick={clear}>
                  {t("clear")}
                </Button>
              ) : null}
            </Row>
            <div>
              <p className="label" style={{ margin: "0 0 8px" }}>
                {t("examples")}
              </p>
              <ul className="guide-chips">
                {EXAMPLE_QUESTIONS[guideLang].map((ex) => (
                  <li key={ex}>
                    <button
                      type="button"
                      className="guide-chip"
                      lang={guideLang}
                      onClick={() => {
                        setQuestion(ex);
                        ask(ex, guideLang);
                      }}
                    >
                      {ex}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </Stack>
        </form>
      </Card>

      <div ref={resultRef} tabIndex={-1} aria-live="polite" className="stack" style={{ outline: "none" }}>
        {asked ? <Result asked={asked} onCancel={cancel} canExplain={cloud} onExplain={explain} t={t} /> : null}
      </div>

      <Card aria-labelledby="guide-browse-h">
        <h2 id="guide-browse-h">{t("browseTitle")}</h2>
        <BrowseSections key={guideLang} lang={guideLang} />
      </Card>

      <Card aria-labelledby="guide-sources-h">
        <h2 id="guide-sources-h">{t("sourcesTitle")}</h2>
        <SourcesList lang={guideLang} />
      </Card>
    </>
  );
}
