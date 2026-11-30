/**
 * Volunteer-desk triage pipeline (docs/PLAN.md section 6).
 *
 *   messages -> chunkTriageInputs -> per batch: buildTriagePrompt -> generate("triage") -> parseTriageOutput
 *   -> groupDuplicates over the full list.
 *
 * Engines:
 *  - "on-device": Gemini Nano only (InferenceMode.ONLY_ON_DEVICE). Nothing leaves the machine. A batch that the
 *    model cannot answer is filled by the keyword rules, never by the cloud.
 *  - "cloud": only after the volunteer's explicit consent (InferenceMode.ONLY_IN_CLOUD).
 *  - "rules": deterministic ruleTriage, no model at all.
 * Every item carries its own source ('on-device' | 'cloud' | 'rules') for the badge.
 */
import {
  buildTriagePrompt,
  chunkTriageInputs,
  groupDuplicates,
  parseTriageOutput,
  ruleTriage,
  type PromptTemplate,
  type TriageInput,
  type TriageItem,
  type TriageLabel,
} from "@iris/core";
import { InferenceMode } from "firebase/ai";
import { generate, type AiErrorKind, type OnDeviceAvailability } from "../../firebase/ai.ts";
import { getPrompt } from "../../firebase/prompts.ts";

export type DeskEngine = "on-device" | "cloud" | "rules";

/** Batch sizes: small for Gemini Nano (4k-token context, short outputs), larger for the cloud. */
const BATCH: Record<Exclude<DeskEngine, "rules">, { maxMessages: number; maxChars: number; maxOutputTokens: number; timeoutMs: number }> = {
  "on-device": { maxMessages: 6, maxChars: 1800, maxOutputTokens: 900, timeoutMs: 90_000 },
  cloud: { maxMessages: 20, maxChars: 8000, maxOutputTokens: 4096, timeoutMs: 60_000 },
};

/** Errors after which further model calls in this run are pointless (rules take over the rest). */
const FATAL: ReadonlySet<AiErrorKind> = new Set(["no-ai", "on-device-unavailable", "cloud-unavailable", "aborted"]);

export interface TriageProgress {
  doneMessages: number;
  totalMessages: number;
  doneBatches: number;
  totalBatches: number;
}

export interface TriageRunOptions {
  signal?: AbortSignal;
  onProgress?: (p: TriageProgress) => void;
  /** Items finished so far (not yet grouped), for a live list while the run continues. */
  onPartial?: (items: TriageItem[]) => void;
}

export interface TriageRunResult {
  items: TriageItem[];
  engine: DeskEngine;
  aborted: boolean;
  /** Batches the model did not answer (filled by rules). */
  fallbackBatches: number;
  /** Last model error, if any. */
  lastError?: AiErrorKind;
}

function rulesFor(batch: TriageInput[]): TriageItem[] {
  return batch.map((m) => ruleTriage(m));
}

export async function runTriage(
  messages: TriageInput[],
  engine: DeskEngine,
  opts: TriageRunOptions = {},
): Promise<TriageRunResult> {
  const total = messages.length;
  if (engine === "rules" || total === 0) {
    const items = groupDuplicates(rulesFor(messages));
    opts.onProgress?.({ doneMessages: total, totalMessages: total, doneBatches: 1, totalBatches: 1 });
    return { items, engine, aborted: false, fallbackBatches: 0 };
  }

  const cfg = BATCH[engine];
  const batches = chunkTriageInputs(messages, { maxMessages: cfg.maxMessages, maxChars: cfg.maxChars });
  const mode = engine === "cloud" ? InferenceMode.ONLY_IN_CLOUD : InferenceMode.ONLY_ON_DEVICE;
  const out: TriageItem[] = [];
  let fallbackBatches = 0;
  let lastError: AiErrorKind | undefined;
  let modelUsable = true;
  let aborted = false;

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b] ?? [];
    if (opts.signal?.aborted) aborted = true;
    let items: TriageItem[] | null = null;

    if (modelUsable && !aborted) {
      const TRIAGE_PROMPT: PromptTemplate = getPrompt("triage");
      const res = await generate("triage", buildTriagePrompt(batch, TRIAGE_PROMPT), {
        schema: TRIAGE_PROMPT.output_schema,
        mode,
        signal: opts.signal,
        timeoutMs: cfg.timeoutMs,
        maxOutputTokens: cfg.maxOutputTokens,
        temperature: 0,
      });
      // Privacy guard: an on-device run must never accept (or have produced) a cloud answer.
      const src = res.source;
      if (src !== "none" && !(engine === "on-device" && src === "cloud") && res.text) {
        items = parseTriageOutput(res.text, batch, src);
      } else {
        lastError = res.error?.kind ?? (res.source === "cloud" ? "failed" : "blocked");
        if (FATAL.has(lastError)) modelUsable = false;
        if (lastError === "aborted" || opts.signal?.aborted) aborted = true;
      }
    }

    if (!items) {
      if (!aborted) fallbackBatches += 1;
      items = rulesFor(batch);
    }
    out.push(...items);
    opts.onProgress?.({
      doneMessages: out.length,
      totalMessages: total,
      doneBatches: b + 1,
      totalBatches: batches.length,
    });
    opts.onPartial?.(out.slice());
  }

  return { items: groupDuplicates(out), engine, aborted, fallbackBatches, lastError };
}

// ---------------------------------------------------------------------------------------------------------
// Engine choice
// ---------------------------------------------------------------------------------------------------------

export type PlanReason = "large-batch" | "no-on-device";

export interface TriagePlan {
  /** What runs without asking. */
  engine: DeskEngine;
  /** When set, the cloud would be better and needs explicit consent first. */
  cloudOffer?: PlanReason;
}

/**
 * On-device whenever Gemini Nano is ready and the batch is not above Remote Config
 * `triage_cloud_batch_threshold`. Above it, or without on-device, the cloud is OFFERED (consent), never used
 * silently. Without consent: on-device anyway (if ready) or rules.
 */
export function planTriage(count: number, device: OnDeviceAvailability, cloudOk: boolean, threshold: number): TriagePlan {
  const deviceReady = device === "available";
  const limit = Number.isFinite(threshold) && threshold > 0 ? threshold : 200;
  if (deviceReady && count <= limit) return { engine: "on-device" };
  const fallback: DeskEngine = deviceReady ? "on-device" : "rules";
  if (cloudOk) return { engine: fallback, cloudOffer: deviceReady ? "large-batch" : "no-on-device" };
  return { engine: fallback };
}

// ---------------------------------------------------------------------------------------------------------
// Sorting / counting
// ---------------------------------------------------------------------------------------------------------

export const LABEL_ORDER: readonly TriageLabel[] = ["rescue", "medical", "supplies", "info", "duplicate"];

export function labelRank(l: TriageLabel): number {
  const i = LABEL_ORDER.indexOf(l);
  return i < 0 ? LABEL_ORDER.length : i;
}

export function countBy<T extends string>(values: readonly T[]): Partial<Record<T, number>> {
  const out: Partial<Record<T, number>> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
}
