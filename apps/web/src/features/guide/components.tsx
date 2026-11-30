import { useMemo, useState } from "react";
import { tokenize, type GuideSource, type Lang, type Passage } from "@iris/core";
import { guideMessages, type GuideMessageKey } from "../../i18n/guide.ts";
import { useT, type TFn } from "../../i18n/index.ts";
import { Pill } from "../../ui/index.ts";
import { collapseWs, quotedRanges, toSegments, type Range } from "./highlight.ts";
import { getSections, getSource, PACKS } from "./packs.ts";

type T = TFn<GuideMessageKey>;

/** Only http(s) links are rendered as links. */
function safeUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function Highlighted({ text, ranges }: { text: string; ranges: readonly Range[] }) {
  const segs = toSegments(text, ranges);
  return (
    <>
      {segs.map((s, i) =>
        s.quoted ? (
          <mark key={i} className="guide-quote">
            {s.text}
          </mark>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}

export function Citation({ source, t }: { source: GuideSource | undefined; t: T }) {
  if (!source) return null;
  const href = safeUrl(source.url);
  return (
    <p className="guide-cite">
      <span>
        {t("source")}: {source.publisher} — {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {source.title}
          </a>
        ) : (
          source.title
        )}
        {source.date ? ` · ${t("published")}: ${source.date}` : ""}
      </span>
      {source.licence ? (
        <span className="guide-cite-licence">
          {t("licence")}: {source.licence}
        </span>
      ) : null}
    </p>
  );
}

/** One stored passage, with the parts quoted in the answer highlighted. */
export function PassageCard({
  passage,
  lang,
  quoteFrom,
  showSection = true,
}: {
  passage: Passage;
  lang: Lang;
  /** Answer text; spans of the passage that appear in it verbatim are highlighted. */
  quoteFrom?: string;
  showSection?: boolean;
}) {
  const t = useT(guideMessages);
  const text = collapseWs(passage.text);
  const ranges = useMemo(() => (quoteFrom ? quotedRanges(text, [quoteFrom]) : []), [text, quoteFrom]);
  const quoted = ranges.length > 0;
  return (
    <article className={`guide-passage${quoted ? " is-quoted" : ""}`} lang={lang} aria-label={passage.section}>
      {showSection || quoted ? (
        <div className="guide-passage-head">
          {showSection ? <p className="guide-passage-section">{passage.section}</p> : <span />}
          {quoted ? <Pill tone="ok">{t("quotedTag")}</Pill> : null}
        </div>
      ) : null}
      <p className="guide-passage-text">
        <Highlighted text={text} ranges={ranges} />
      </p>
      <Citation source={getSource(lang, passage.sourceId)} t={t} />
    </article>
  );
}

/** Offline browsing of every section of the selected pack, with a folding-aware filter. */
export function BrowseSections({ lang, initialFilter = "" }: { lang: Lang; initialFilter?: string }) {
  const t = useT(guideMessages);
  const [filter, setFilter] = useState(initialFilter);
  const sections = getSections(lang);
  const pack = PACKS[lang];

  const haystacks = useMemo(
    () => sections.map((s) => ` ${tokenize(`${s.title} ${s.passages.map((p) => p.text).join(" ")}`).join(" ")}`),
    [sections],
  );
  const visible = useMemo(() => {
    const needle = tokenize(filter).join(" ");
    if (!needle) return sections;
    return sections.filter((_s, i) => haystacks[i]!.includes(` ${needle}`));
  }, [filter, sections, haystacks]);

  const filterId = `guide-browse-filter-${lang}`;
  return (
    <div className="stack">
      <p className="muted small" style={{ margin: 0 }}>
        {t("browseIntro")} {t("browseCount", { sections: sections.length, passages: pack.passages.length })} ·{" "}
        {t("packVersion", { version: pack.version })}
      </p>
      <div className="field">
        <label htmlFor={filterId}>{t("browseFilter")}</label>
        <input
          id={filterId}
          className="input"
          type="search"
          value={filter}
          placeholder={t("browseFilterPlaceholder")}
          onChange={(e) => setFilter(e.target.value)}
          autoComplete="off"
        />
      </div>
      {visible.length === 0 ? (
        <p className="muted">{t("browseNoMatch")}</p>
      ) : (
        <div className="guide-sections">
          {visible.map((s) => (
            <details key={s.title} className="guide-section" open={visible.length <= 3 && filter.trim() !== ""}>
              <summary>
                <span lang={lang}>{s.title}</span>
                <span className="guide-section-count">{s.passages.length}</span>
              </summary>
              <div className="guide-section-body">
                {s.passages.map((p) => (
                  <PassageCard key={p.id} passage={p} lang={lang} showSection={false} />
                ))}
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

export function SourcesList({ lang }: { lang: Lang }) {
  const t = useT(guideMessages);
  return (
    <div className="stack">
      <ul className="guide-sources">
        {PACKS[lang].sources.map((s) => {
          const href = safeUrl(s.url);
          return (
            <li key={s.id} className="small">
              <strong>{s.publisher}</strong> —{" "}
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {s.title}
                </a>
              ) : (
                s.title
              )}
              {s.date ? ` (${s.date})` : ""}
              <br />
              <span className="muted">{s.licence}</span>
            </li>
          );
        })}
      </ul>
      <p className="muted small" style={{ margin: 0 }}>
        {t("disclaimer")}
      </p>
    </div>
  );
}
