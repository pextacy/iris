/**
 * Exact-quote highlighting shared by the answer view and the passage cards.
 * Uses the same rule as core's guardAnswer: whitespace runs are collapsed and a quote is an exact substring
 * of at least MIN_QUOTE_CHARS characters that contains a letter or digit.
 */
import { MIN_QUOTE_CHARS } from "@iris/core";

export interface Range {
  start: number;
  end: number;
}

export interface Segment {
  text: string;
  quoted: boolean;
}

export function collapseWs(s: string): string {
  return s.replace(/\s+/gu, " ").trim();
}

const HAS_WORD = /[\p{L}\p{N}]/u;

/**
 * Ranges of `text` that occur verbatim in any of `sources` (greedy, longest match from left to right).
 * `text` and `sources` should already be whitespace-collapsed.
 */
export function quotedRanges(text: string, sources: readonly string[], min = MIN_QUOTE_CHARS): Range[] {
  const out: Range[] = [];
  const srcs = sources.filter((s) => s.length >= min);
  if (srcs.length === 0 || text.length < min) return out;
  const inAny = (frag: string) => srcs.some((s) => s.includes(frag));
  let i = 0;
  while (i + min <= text.length) {
    const w = text.slice(i, i + min);
    if (!HAS_WORD.test(w) || !inAny(w)) {
      i++;
      continue;
    }
    let end = i + min;
    while (end < text.length && inAny(text.slice(i, end + 1))) end++;
    out.push({ start: i, end });
    i = end;
  }
  return out;
}

export function toSegments(text: string, ranges: readonly Range[]): Segment[] {
  const segs: Segment[] = [];
  let pos = 0;
  for (const r of ranges) {
    if (r.start > pos) segs.push({ text: text.slice(pos, r.start), quoted: false });
    segs.push({ text: text.slice(r.start, r.end), quoted: true });
    pos = r.end;
  }
  if (pos < text.length) segs.push({ text: text.slice(pos), quoted: false });
  return segs;
}

/**
 * Share of the answer's letters/digits that sit inside quoted ranges (0..1). Used to refuse answers that
 * carry a short real quote next to invented text.
 */
export function quotedCoverage(text: string, ranges: readonly Range[]): number {
  const count = (s: string) => (s.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const total = count(text);
  if (total === 0) return 0;
  const inside = ranges.reduce((n, r) => n + count(text.slice(r.start, r.end)), 0);
  return inside / total;
}
