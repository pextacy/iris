/**
 * Guide Q&A pipeline (docs/PLAN.md section 4):
 *   medical-diagnosis check -> BM25 top-k over the stored pack -> below threshold: NOT_IN_GUIDE
 *   -> guide_answer prompt (PREFER_ON_DEVICE) -> schema check -> guardAnswer -> quote coverage check
 *   -> answer with quoted passages, or the passages themselves.
 *
 * Retrieval is synchronous and offline (`retrieve`), so the UI can show passages at once and the model answer
 * when it arrives (`answerFromHits`).
 */
import {
  DEFAULT_MIN_COVERAGE,
  DEFAULT_MIN_MATCHED_TERMS,
  formatPassagesForPrompt,
  guardAnswer,
  isNotInGuide,
  NOT_IN_GUIDE,
  parseModelJson,
  renderPrompt,
  search,
  type Lang,
  type PromptTemplate,
  type ScoredHit,
} from "@iris/core";
import { InferenceMode } from "firebase/ai";
import { generate, type AiErrorKind } from "../../firebase/ai.ts";
import { getPrompt } from "../../firebase/prompts.ts";
import { getIndex } from "./packs.ts";
import { isMedicalDiagnosisQuestion } from "./medical.ts";
import { collapseWs, quotedCoverage, quotedRanges } from "./highlight.ts";

/** Questions longer than this are cut before retrieval and prompting. */
export const MAX_QUESTION_CHARS = 500;
/** Minimum share of the answer's letters that must be verbatim guide text (in addition to guardAnswer). */
export const MIN_QUOTED_COVERAGE = 0.75;

export type RetrievalOutcome =
  | { kind: "medical"; hits: ScoredHit[] }
  | { kind: "not-in-guide" }
  | { kind: "hits"; hits: ScoredHit[] };

export interface RetrieveOptions {
  topK: number;
  threshold: number;
  /** Relevance guard (Remote Config retrieval_min_matched_terms / retrieval_min_coverage). */
  minMatchedTerms?: number;
  minCoverage?: number;
}

function sanitiseNumber(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function retrievalOptions(rc: {
  retrieval_top_k?: unknown;
  retrieval_threshold?: unknown;
  retrieval_min_matched_terms?: unknown;
  retrieval_min_coverage?: unknown;
}): RetrieveOptions {
  return {
    topK: Math.round(sanitiseNumber(rc.retrieval_top_k, 3, 1, 5)),
    threshold: sanitiseNumber(rc.retrieval_threshold, 1.5, 0, 100),
    minMatchedTerms: Math.round(
      sanitiseNumber(rc.retrieval_min_matched_terms ?? DEFAULT_MIN_MATCHED_TERMS, DEFAULT_MIN_MATCHED_TERMS, 0, 20),
    ),
    minCoverage: sanitiseNumber(rc.retrieval_min_coverage ?? DEFAULT_MIN_COVERAGE, DEFAULT_MIN_COVERAGE, 0, 1),
  };
}

function searchOpts(opts: RetrieveOptions) {
  return { topK: opts.topK, threshold: opts.threshold, minMatchedTerms: opts.minMatchedTerms, minCoverage: opts.minCoverage };
}

export function cleanQuestion(q: string): string {
  return collapseWs(q).slice(0, MAX_QUESTION_CHARS);
}

/** Deterministic, offline step. Medical-diagnosis questions are routed to 112 first. */
export function retrieve(question: string, lang: Lang, opts: RetrieveOptions): RetrievalOutcome {
  const q = cleanQuestion(question);
  if (isMedicalDiagnosisQuestion(q)) {
    // Offer the guide's own first-aid basics for reading, never an AI answer.
    const hits = search(getIndex(lang), q, searchOpts(opts));
    return { kind: "medical", hits };
  }
  const hits = search(getIndex(lang), q, searchOpts(opts));
  if (hits.length === 0) return { kind: "not-in-guide" };
  return { kind: "hits", hits };
}

export type AnswerOutcome =
  /** Verified answer: guard passed and coverage is high enough. */
  | { kind: "answer"; text: string; source: "on-device" | "cloud"; citedIds: string[] }
  /** Model said the passages do not answer the question. */
  | { kind: "model-not-in-guide"; source: "on-device" | "cloud" }
  /** No AI at all: show passages (deterministic fallback). */
  | { kind: "no-ai" }
  /** Model output failed schema, guard or coverage: show passages. */
  | { kind: "unverified"; source: "on-device" | "cloud" }
  | { kind: "error"; reason: AiErrorKind }
  | { kind: "aborted" };

interface GuideModelOutput {
  answer: string;
  passage_ids: string[];
  in_guide: boolean;
}

/** Strict check against spec/prompts/guide_answer.json output_schema. */
export function validateGuideOutput(v: unknown): GuideModelOutput | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.answer !== "string" || o.answer.length > 1200) return null;
  if (typeof o.in_guide !== "boolean") return null;
  if (!Array.isArray(o.passage_ids) || o.passage_ids.length > 3) return null;
  if (!o.passage_ids.every((x) => typeof x === "string")) return null;
  return { answer: o.answer, passage_ids: o.passage_ids as string[], in_guide: o.in_guide };
}

/** Ask the model for a quoted answer over the retrieved passages; never throws. */
export async function answerFromHits(
  question: string,
  lang: Lang,
  hits: ScoredHit[],
  signal?: AbortSignal,
): Promise<AnswerOutcome> {
  const GUIDE_PROMPT: PromptTemplate = getPrompt("guide_answer");
  let prompt: { system: string; user: string };
  try {
    prompt = renderPrompt(GUIDE_PROMPT, {
      lang,
      not_in_guide: NOT_IN_GUIDE[lang],
      question: cleanQuestion(question),
      passages: formatPassagesForPrompt(hits.map((h) => h.passage)),
    });
  } catch {
    return { kind: "error", reason: "failed" };
  }

  const res = await generate("guide_answer", prompt, {
    schema: GUIDE_PROMPT.output_schema,
    maxOutputTokens: 400,
    temperature: 0,
    timeoutMs: 45_000,
    signal,
  });

  if (res.source === "none") {
    const kind = res.error?.kind;
    if (kind === "aborted") return { kind: "aborted" };
    if (kind === "no-ai" || kind === "on-device-unavailable" || kind === "cloud-unavailable" || kind === undefined) {
      return { kind: "no-ai" };
    }
    return { kind: "error", reason: kind };
  }
  const source = res.source;

  const parsed = parseModelJson(res.text);
  const out = parsed.ok ? validateGuideOutput(parsed.value) : null;
  if (!out) return { kind: "unverified", source };

  if (!out.in_guide || isNotInGuide(out.answer)) return { kind: "model-not-in-guide", source };

  const guard = guardAnswer(out.answer, hits);
  if (!guard.answer || !guard.quoted) return { kind: "unverified", source };

  const text = collapseWs(guard.answer);
  const ranges = quotedRanges(text, hits.map((h) => collapseWs(h.passage.text)));
  if (quotedCoverage(text, ranges) < MIN_QUOTED_COVERAGE) return { kind: "unverified", source };

  const hitIds = new Set(hits.map((h) => h.passage.id));
  const citedIds = out.passage_ids.filter((id) => hitIds.has(id));
  return { kind: "answer", text, source, citedIds };
}

// ---------------------------------------------------------------------------------------------------------
// "Longer explanation" (online only, guide_explain, PREFER_IN_CLOUD)
// ---------------------------------------------------------------------------------------------------------

/** Max sentences the explanation may join (spec/prompts/guide_explain.json rule 1). */
export const MAX_EXPLAIN_SENTENCES = 8;

export type ExplainOutcome =
  /** Verified: passes guardAnswer (exact passage substring) and the quote coverage check. */
  | { kind: "explained"; text: string; source: "on-device" | "cloud"; citedIds: string[] }
  /** Model said the passages do not answer, or output failed schema / guard: show the passages. */
  | { kind: "unverified"; source: "on-device" | "cloud" }
  | { kind: "unavailable" }
  | { kind: "aborted" };

/** Strict check against spec/prompts/guide_explain.json output_schema. */
export function validateExplainOutput(v: unknown): GuideModelOutput | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.answer !== "string" || o.answer.length > 2400) return null;
  if (typeof o.in_guide !== "boolean") return null;
  if (!Array.isArray(o.passage_ids) || o.passage_ids.length > 3) return null;
  if (!o.passage_ids.every((x) => typeof x === "string")) return null;
  return { answer: o.answer, passage_ids: o.passage_ids as string[], in_guide: o.in_guide };
}

const SENTENCE_SPLIT = /(?<=[.!?…]["'»”’)\]]*)\s+/u;

/**
 * The first `max` sentences, cut at a sentence boundary; kept text is unchanged. Extra sentences are dropped,
 * never rewritten (same rule as iOS ExplainGuard.firstSentences and Android GuidePrompt MAX_SENTENCES).
 */
export function firstSentences(text: string, max = MAX_EXPLAIN_SENTENCES): string {
  const parts = collapseWs(text).split(SENTENCE_SPLIT);
  let count = 0;
  const kept: string[] = [];
  for (const part of parts) {
    if (count >= max) break;
    kept.push(part);
    if (/[\p{L}\p{N}]/u.test(part)) count++;
  }
  return kept.join(" ");
}

/**
 * Ask the cloud model for a longer explanation over the SAME retrieved passages (fenced DATA, nothing else from
 * the device is sent). The reply goes through the core answer guard; on any failure the caller shows the
 * passages. Callers offer this only after a verified, quoted answer (never for out-of-guide or medical
 * questions) and only when the cloud is reachable. Never throws.
 */
export async function explainFromHits(
  question: string,
  lang: Lang,
  hits: ScoredHit[],
  signal?: AbortSignal,
): Promise<ExplainOutcome> {
  if (hits.length === 0) return { kind: "unavailable" };
  const template: PromptTemplate = getPrompt("guide_explain");
  let prompt: { system: string; user: string };
  try {
    prompt = renderPrompt(template, {
      lang,
      not_in_guide: NOT_IN_GUIDE[lang],
      question: cleanQuestion(question),
      passages: formatPassagesForPrompt(hits.map((h) => h.passage)),
    });
  } catch {
    return { kind: "unavailable" };
  }
  const res = await generate("guide_explain", prompt, {
    schema: template.output_schema,
    mode: InferenceMode.PREFER_IN_CLOUD,
    maxOutputTokens: 900,
    temperature: 0,
    timeoutMs: 60_000,
    signal,
  });
  if (res.source === "none") return res.error?.kind === "aborted" ? { kind: "aborted" } : { kind: "unavailable" };
  const source = res.source;

  const parsed = parseModelJson(res.text);
  const out = parsed.ok ? validateExplainOutput(parsed.value) : null;
  if (!out || !out.in_guide || isNotInGuide(out.answer)) return { kind: "unverified", source };

  // Over-long replies are cut to MAX_EXPLAIN_SENTENCES first; the cut text must still pass every check below.
  const guard = guardAnswer(firstSentences(out.answer), hits);
  if (!guard.answer || !guard.quoted) return { kind: "unverified", source };
  const text = collapseWs(guard.answer);
  const ranges = quotedRanges(text, hits.map((h) => collapseWs(h.passage.text)));
  if (quotedCoverage(text, ranges) < MIN_QUOTED_COVERAGE) return { kind: "unverified", source };

  const hitIds = new Set(hits.map((h) => h.passage.id));
  const texts = hits.map((h) => ({ id: h.passage.id, text: collapseWs(h.passage.text) }));
  // Sources: ids the model cited (if real) plus any passage actually quoted.
  const quotedIds = texts.filter((p) => quotedRanges(text, [p.text]).length > 0).map((p) => p.id);
  const citedIds = [...new Set([...out.passage_ids.filter((id) => hitIds.has(id)), ...quotedIds])];
  return { kind: "explained", text, source, citedIds };
}
