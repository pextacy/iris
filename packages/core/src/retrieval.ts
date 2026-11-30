import type { GuidePack, GuideSource, Lang, Passage, RetrievalHit } from "./types.ts";
import { rawTokens } from "./text/normalize.ts";
import { isStopword } from "./text/stopwords.ts";
import { stem } from "./text/stem.ts";

/** BM25 parameters fixed by the spec. */
export const BM25_K1 = 1.2;
export const BM25_B = 0.75;
/** Defaults mirror spec/remote-config.json (retrieval_top_k, retrieval_threshold). */
export const DEFAULT_TOP_K = 3;
export const DEFAULT_THRESHOLD = 1.5;
/**
 * Relevance guard defaults, mirroring spec/remote-config.json (retrieval_min_matched_terms,
 * retrieval_min_coverage). A hit is kept only if its score >= threshold AND it passes
 * `passesRelevanceGuard` (>= minMatchedTerms distinct matched query terms, or >= minCoverage of the
 * query terms by count or by idf weight).
 */
export const DEFAULT_MIN_MATCHED_TERMS = 2;
export const DEFAULT_MIN_COVERAGE = 0.5;

export interface Bm25Index {
  passages: Passage[];
  /** Analysed terms per passage (same order as passages): stop words removed, stemmed by `lang`. */
  docTokens: string[][];
  /** Document frequency per term. */
  df: Map<string, number>;
  avgdl: number;
  pack?: GuidePack;
  /** Language used for stop words and stemming; undefined = both stop lists, no stemming. */
  lang?: Lang;
  /** Term frequencies per passage (same order as passages). */
  tf: Map<string, number>[];
  /** Precomputed idf per term. */
  idf: Map<string, number>;
  /** Postings: term -> indexes of passages containing it (ascending). */
  postings: Map<string, number[]>;
  sourcesById: Map<string, GuideSource>;
}

export interface SearchOptions {
  /** Default 3 (Remote Config retrieval_top_k). */
  topK?: number;
  /** Minimum BM25 score; hits below are dropped (Remote Config retrieval_threshold). Default 1.5. */
  threshold?: number;
  /** Relevance guard: distinct matched query terms that alone make a hit relevant (Remote Config
   * retrieval_min_matched_terms). Default 2; non-finite -> default; floored, negative -> 0. */
  minMatchedTerms?: number;
  /** Relevance guard: share of distinct query content terms a hit must match otherwise (Remote Config
   * retrieval_min_coverage). Default 0.5; non-finite -> default. */
  minCoverage?: number;
}

export interface BuildIndexOptions {
  /** Overrides pack.lang (required to get stemming for a bare passage list). */
  lang?: Lang;
}

/** A retrieval hit plus the (analysed) query terms that matched the passage. */
export interface ScoredHit extends RetrievalHit {
  matchedTerms: string[];
}

/**
 * Tokenizer: Turkish-aware ASCII folding + lowercase (I, İ, ı -> i; ç ğ ö ş ü -> c g o s u),
 * every char outside [a-z0-9] becomes a separator, split, drop empty tokens.
 * No stemming, no stop words here; see `analyze` for the terms BM25 actually uses.
 */
export function tokenize(text: string): string[] {
  return rawTokens(text);
}

/**
 * Index/query analysis: tokenize, drop single-letter tokens and stop words (tr/en list, or both when
 * `lang` is unknown), then light stemming (tr: 5-char prefix, en: inflection stripping).
 */
export function analyze(text: string, lang?: Lang): string[] {
  const out: string[] = [];
  for (const t of rawTokens(text)) {
    if (t.length < 2 && !/[0-9]/.test(t)) continue;
    if (isStopword(t, lang)) continue;
    out.push(stem(t, lang));
  }
  return out;
}

/** Build a BM25 index over a guide pack (or a bare passage list). Passage text + section are indexed. */
export function buildIndex(pack: GuidePack | Passage[], opts: BuildIndexOptions = {}): Bm25Index {
  const isPack = !Array.isArray(pack);
  const passages = isPack ? pack.passages : pack;
  const lang = opts.lang ?? (isPack ? pack.lang : undefined);

  const docTokens: string[][] = [];
  const tf: Map<string, number>[] = [];
  const df = new Map<string, number>();
  const postings = new Map<string, number[]>();
  let total = 0;

  passages.forEach((p, i) => {
    const toks = analyze(`${p.section}\n${p.text}`, lang);
    docTokens.push(toks);
    total += toks.length;
    const m = new Map<string, number>();
    for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1);
    tf.push(m);
    for (const t of m.keys()) {
      df.set(t, (df.get(t) ?? 0) + 1);
      let list = postings.get(t);
      if (!list) postings.set(t, (list = []));
      list.push(i);
    }
  });

  const n = passages.length;
  const idf = new Map<string, number>();
  for (const [t, d] of df) idf.set(t, Math.log(1 + (n - d + 0.5) / (d + 0.5)));

  const sourcesById = new Map<string, GuideSource>();
  if (isPack) for (const s of pack.sources ?? []) sourcesById.set(s.id, s);

  return {
    passages,
    docTokens,
    df,
    avgdl: n > 0 ? total / n : 0,
    ...(isPack ? { pack } : {}),
    ...(lang ? { lang } : {}),
    tf,
    idf,
    postings,
    sourcesById,
  };
}

/**
 * BM25 (k1=1.2, b=0.75, idf = ln(1 + (N - df + 0.5) / (df + 0.5))) search.
 * Query terms are analysed like passages and de-duplicated (each distinct term counts once).
 * Returns up to topK hits with score >= threshold that also pass the relevance guard
 * (`passesRelevanceGuard`), sorted by score desc then passage id asc.
 * Empty result means "not in the guide" (caller shows NOT_IN_GUIDE text).
 */
export function search(index: Bm25Index, query: string, opts: SearchOptions = {}): ScoredHit[] {
  const topK = sanitizeTopK(opts.topK);
  const threshold = Number.isFinite(opts.threshold) ? (opts.threshold as number) : DEFAULT_THRESHOLD;
  const minMatched = sanitizeMinMatched(opts.minMatchedTerms);
  const minCoverage = Number.isFinite(opts.minCoverage) ? (opts.minCoverage as number) : DEFAULT_MIN_COVERAGE;
  if (topK === 0 || index.passages.length === 0) return [];

  const queryTerms = [...new Set(analyze(query, index.lang))];
  const terms = queryTerms.filter((t) => index.postings.has(t));
  if (terms.length === 0) return [];
  const queryIdf = queryTermsIdf(index, queryTerms);

  const scores = new Map<number, number>();
  const matched = new Map<number, string[]>();
  const avgdl = index.avgdl || 1;

  for (const term of terms) {
    const idf = index.idf.get(term)!;
    for (const i of index.postings.get(term)!) {
      const f = index.tf[i]!.get(term)!;
      const dl = index.docTokens[i]!.length;
      const s = (idf * (f * (BM25_K1 + 1))) / (f + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgdl));
      scores.set(i, (scores.get(i) ?? 0) + s);
      let m = matched.get(i);
      if (!m) matched.set(i, (m = []));
      m.push(term);
    }
  }

  const hits: ScoredHit[] = [];
  for (const [i, score] of scores) {
    if (score < threshold) continue;
    const m = matched.get(i)!;
    if (!passesRelevanceGuard(m.length, queryTerms.length, sumIdf(index, m), queryIdf, minMatched, minCoverage)) {
      continue;
    }
    const passage = index.passages[i]!;
    const source = index.sourcesById.get(passage.sourceId);
    hits.push({ passage, score, matchedTerms: matched.get(i)!, ...(source ? { source } : {}) });
  }
  hits.sort((a, b) =>
    b.score - a.score || (a.passage.id < b.passage.id ? -1 : a.passage.id > b.passage.id ? 1 : 0),
  );
  return hits.slice(0, topK);
}

/**
 * Relevance guard, identical on web, Android and iOS. A hit matched `matchedCount` of the
 * `queryTermCount` distinct analysed query terms (terms unknown to the index included); `matchedIdf` is
 * the sum of the matched terms' idf and `queryIdf` the sum over all query terms (unknown terms weigh
 * `unknownTermIdf`, i.e. an idf with df = 0). The hit is relevant when matchedCount >= 1 and
 *   matchedCount >= minMatchedTerms
 *   OR matchedCount / queryTermCount >= minCoverage          ("trapped under rubble": 1 of 2)
 *   OR matchedIdf / queryIdf >= minCoverage                  ("wheelchair during earthquake": the rare term)
 * so "best pizza recipe" or "Yarın hava nasıl olacak?" (one stray word out of three) are rejected.
 */
export function passesRelevanceGuard(
  matchedCount: number,
  queryTermCount: number,
  matchedIdf: number,
  queryIdf: number,
  minMatchedTerms: number = DEFAULT_MIN_MATCHED_TERMS,
  minCoverage: number = DEFAULT_MIN_COVERAGE,
): boolean {
  if (matchedCount < 1 || queryTermCount < 1) return false;
  if (matchedCount >= minMatchedTerms) return true;
  if (matchedCount / queryTermCount >= minCoverage) return true;
  return queryIdf > 0 && matchedIdf / queryIdf >= minCoverage;
}

/** Weight of a query term the index has never seen: idf with df = 0, ln(1 + (N + 0.5) / 0.5). */
export function unknownTermIdf(index: Bm25Index): number {
  return Math.log(1 + (index.passages.length + 0.5) / 0.5);
}

/** Sum of idf over distinct query terms in query order; unknown terms weigh `unknownTermIdf`. */
function queryTermsIdf(index: Bm25Index, terms: string[]): number {
  const unknown = unknownTermIdf(index);
  let sum = 0;
  for (const t of terms) sum += index.idf.get(t) ?? unknown;
  return sum;
}

function sumIdf(index: Bm25Index, terms: string[]): number {
  let sum = 0;
  for (const t of terms) sum += index.idf.get(t)!;
  return sum;
}

function sanitizeMinMatched(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return DEFAULT_MIN_MATCHED_TERMS;
  return Math.max(0, Math.floor(n));
}

function sanitizeTopK(k: number | undefined): number {
  if (k === undefined || !Number.isFinite(k)) return DEFAULT_TOP_K;
  return Math.max(0, Math.floor(k));
}
