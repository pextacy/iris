import type { Lang, Passage, RetrievalHit } from "./types.ts";

/** Fixed out-of-guide answer. Never paraphrase. */
export const NOT_IN_GUIDE: Readonly<Record<Lang, string>> = {
  tr: "Bu rehberde yok — 112'yi arayın",
  en: "Not in the guide — call 112",
};

/** Minimum length of an exact passage substring the model answer must contain. */
export const MIN_QUOTE_CHARS = 20;

export interface GuardResult {
  /** The model answer when it passed the guard; null when the caller must show passages instead. */
  answer: string | null;
  /** True when the answer contains at least one exact substring (>= 20 chars) of a retrieved passage. */
  quoted: boolean;
  /** Passages to display: the retrieved passages when the guard failed (or always, for citation). */
  fallbackPassages: Passage[];
}

/** Collapse every whitespace run (incl. NBSP, newlines) to one ASCII space and trim. */
function collapseWs(s: string): string {
  return s.replace(/\s+/gu, " ").trim();
}

/** True when `answer` is exactly one of the NOT_IN_GUIDE strings (after whitespace collapsing). */
export function isNotInGuide(answer: string): boolean {
  const a = collapseWs(answer);
  return a === NOT_IN_GUIDE.tr || a === NOT_IN_GUIDE.en;
}

/**
 * True when `haystack` contains a substring of `passage` of length >= minQuote.
 * Any such substring contains a window of exactly minQuote chars, so checking all windows is exact.
 * Windows made only of spaces/punctuation do not count (they quote nothing).
 */
function containsQuote(haystack: string, passage: string, minQuote: number): boolean {
  if (passage.length < minQuote || haystack.length < minQuote) return false;
  for (let i = 0; i + minQuote <= passage.length; i++) {
    const w = passage.slice(i, i + minQuote);
    if (!/[\p{L}\p{N}]/u.test(w)) continue;
    if (haystack.includes(w)) return true;
  }
  return false;
}

/**
 * Answer guard. If `hits` is empty -> answer null, quoted false, fallbackPassages [] (caller shows NOT_IN_GUIDE).
 * Otherwise the answer passes if it contains an exact substring of length >= MIN_QUOTE_CHARS of any hit's
 * passage text (comparison on raw text after whitespace collapsing). Failing answers are dropped and the
 * passages returned instead. Answers equal to a NOT_IN_GUIDE string pass through as-is with quoted false.
 *
 * fallbackPassages is always the retrieved passages (in hit order, deduped by id) when hits is non-empty,
 * so callers can show them as citations under a passing answer, or instead of a failing one.
 * The returned answer is the model text trimmed; it is never rewritten. `opts.minQuote` can only raise the
 * threshold (values below MIN_QUOTE_CHARS are ignored). Never throws.
 */
export function guardAnswer(answer: string, hits: RetrievalHit[], opts?: { minQuote?: number }): GuardResult {
  const list = Array.isArray(hits) ? hits.filter((h) => h && h.passage && typeof h.passage.text === "string") : [];
  if (list.length === 0) return { answer: null, quoted: false, fallbackPassages: [] };

  const seen = new Set<string>();
  const passages: Passage[] = [];
  for (const h of list) {
    if (seen.has(h.passage.id)) continue;
    seen.add(h.passage.id);
    passages.push(h.passage);
  }

  const text = typeof answer === "string" ? answer.trim() : "";
  if (text === "") return { answer: null, quoted: false, fallbackPassages: passages };
  if (isNotInGuide(text)) return { answer: collapseWs(text), quoted: false, fallbackPassages: passages };

  const requested = opts?.minQuote;
  const minQuote =
    typeof requested === "number" && Number.isFinite(requested) && requested >= 1
      ? Math.max(MIN_QUOTE_CHARS, Math.floor(requested))
      : MIN_QUOTE_CHARS;

  const hay = collapseWs(text);
  const quoted = passages.some((p) => containsQuote(hay, collapseWs(p.text), minQuote));
  return { answer: quoted ? text : null, quoted, fallbackPassages: passages };
}
