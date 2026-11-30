import type { Lang, Passage } from "@iris/core";
import { prepareMessages } from "../../i18n/prepare.ts";
import { useLang, useT, type TFn } from "../../i18n/index.ts";
import { getPackSource } from "./guide.ts";

export type PrepareKey = keyof (typeof prepareMessages)["tr"] & string;
export type PT = TFn<PrepareKey>;

export function formatDate(isoStr: string | null, lang: Lang): string {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(d);
  } catch {
    return d.toISOString().slice(0, 16).replace("T", " ");
  }
}

/** Only http(s) links from the pack are rendered as links. */
function safeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** One-line source attribution for a passage: publisher, title, date, passage id. */
export function SourceLine({ passage, lang }: { passage: Passage; lang: Lang }) {
  const t = useT(prepareMessages);
  const src = getPackSource(lang, passage.sourceId);
  const href = src ? safeUrl(src.url) : null;
  return (
    <span className="prep-source small muted">
      {src ? (
        <>
          {src.publisher} — {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {src.title}
            </a>
          ) : (
            src.title
          )}{" "}
          ({src.date}) ·{" "}
        </>
      ) : null}
      <span className="prep-pid">{t("passageLabel", { id: passage.id })}</span>
    </span>
  );
}

/** A verbatim guide passage with its citation. Used as step hints in the plan wizard. */
export function GuideQuote({ passage }: { passage: Passage }) {
  const { lang } = useLang();
  return (
    <figure className="prep-quote" lang={lang}>
      <blockquote>{passage.text}</blockquote>
      <figcaption>
        <SourceLine passage={passage} lang={lang} />
      </figcaption>
    </figure>
  );
}

/** Collapsible "From the guide" box with one or more passages. */
export function GuideHints({ passages, t }: { passages: Passage[]; t: PT }) {
  if (passages.length === 0) return null;
  return (
    <details className="prep-hints">
      <summary>
        {t("fromGuide")} <span className="muted small">({passages.map((p) => p.id).join(", ")})</span>
      </summary>
      <div className="stack">
        {passages.map((p) => (
          <GuideQuote key={p.id} passage={p} />
        ))}
        <p className="small muted">{t("publicDoc")}</p>
      </div>
    </details>
  );
}
