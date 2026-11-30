/**
 * Firebase AI Logic hybrid inference for the web desk.
 *
 * One entry point for feature code: `generate(task, prompt, options)`. It never throws; it resolves to
 * `{ text, source }` where source is 'on-device' | 'cloud' | 'none'. On 'none' the caller must use its
 * deterministic fallback (manual form, passages only, keyword rules).
 *
 * Routing (docs/PLAN.md section 2): PREFER_ON_DEVICE for status_extract, guide_answer, triage;
 * PREFER_IN_CLOUD for guide_explain, digest and translate.
 *
 * - Firebase configured + App Check on: getGenerativeModel(ai, { mode, onDeviceParams, inCloudParams }).
 * - Cloud impossible (offline, placeholder config, no App Check): the Chrome Prompt API is called directly so
 *   offline features keep working with Gemini Nano, and the result is still labelled 'on-device'.
 *
 * System prompts and fenced user data are built by the caller (renderPrompt from @iris/core). Output must be
 * validated by the caller against the prompt's output_schema; parseJsonOutput() only parses.
 */
import {
  AIError,
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  type AI,
  type GenerationConfig,
  type HybridParams,
  type LanguageModelCreateOptions,
  type LanguageModelExpected,
  type LanguageModelMessage,
  type SchemaRequest,
} from "firebase/ai";
import type { AiSource, PromptTemplate } from "@iris/core";
import { getFirebaseApp, errorMessage } from "./app.ts";
import { initAppCheck } from "./appcheck.ts";
import { getFirebaseStatus, isCloudPossible, setFirebaseStatus } from "./status.ts";
import { getConfig } from "./remoteConfig.ts";

export type AiTask = PromptTemplate["id"];
export type GenerateSource = AiSource | "none";

/** Inference mode per task. */
export const TASK_MODE: Record<AiTask, InferenceMode> = {
  status_extract: InferenceMode.PREFER_ON_DEVICE,
  guide_answer: InferenceMode.PREFER_ON_DEVICE,
  /** Online-only "longer explanation" over the same retrieved passages. */
  guide_explain: InferenceMode.PREFER_IN_CLOUD,
  triage: InferenceMode.PREFER_ON_DEVICE,
  digest: InferenceMode.PREFER_IN_CLOUD,
  translate: InferenceMode.PREFER_IN_CLOUD,
};

/** Used if Remote Config `cloud_model` is empty or names a retired model (gemini-1.x / 2.x). */
export const FALLBACK_CLOUD_MODEL = "gemini-3.5-flash-lite";

export type AiErrorKind =
  | "no-ai" // neither on-device nor cloud usable
  | "cloud-unavailable" // cloud needed but config / App Check / network missing
  | "on-device-unavailable"
  | "timeout"
  | "aborted"
  | "blocked" // safety block or empty response
  | "failed";

export interface AiErrorInfo {
  kind: AiErrorKind;
  message: string;
}

export interface GenerateOptions {
  /** System instruction (already rendered). Sent as systemInstruction (cloud) and a system initial prompt (device). */
  system?: string;
  /** OpenAPI-style output schema from spec/prompts/<id>.json `output_schema`. Enables JSON output. */
  schema?: Record<string, unknown>;
  maxOutputTokens?: number;
  temperature?: number;
  /** Abort after this many ms (default 60 s). */
  timeoutMs?: number;
  signal?: AbortSignal;
  /**
   * Languages declared to Chrome's on-device model. Default ["en"]: Gemini Nano in Chrome supports only
   * en/ja/es/de/fr, so prompts are in English and Turkish user text goes in as fenced data.
   */
  inputLanguages?: string[];
  outputLanguages?: string[];
  /** Override the task's default inference mode (e.g. ONLY_IN_CLOUD for a large triage batch). */
  mode?: InferenceMode;
}

export interface GenerateResult {
  text: string;
  source: GenerateSource;
  error?: AiErrorInfo;
}

export type PromptInput = string | { system?: string; user: string };

// ---------------------------------------------------------------------------------------------------------
// Chrome Prompt API (on-device) detection
// ---------------------------------------------------------------------------------------------------------

export type OnDeviceAvailability = "available" | "downloadable" | "downloading" | "unavailable" | "unsupported";

interface ChromeLanguageModelSession {
  prompt(input: LanguageModelMessage[] | string, options?: { responseConstraint?: object; signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}

interface ChromeLanguageModelStatic {
  availability(options?: LanguageModelCreateOptions): Promise<Exclude<OnDeviceAvailability, "unsupported">>;
  create(options?: LanguageModelCreateOptions): Promise<ChromeLanguageModelSession>;
}

function chromeLanguageModel(): ChromeLanguageModelStatic | null {
  const lm = (globalThis as { LanguageModel?: ChromeLanguageModelStatic }).LanguageModel;
  return lm && typeof lm.availability === "function" ? lm : null;
}

function expected(langs: string[] | undefined): LanguageModelExpected[] {
  return [{ type: "text", languages: langs && langs.length ? langs : ["en"] }];
}

let cachedAvailability: { value: OnDeviceAvailability; at: number } | null = null;

/** Whether Gemini Nano is usable in this browser right now (cached for 30 s). */
export async function getOnDeviceAvailability(force = false): Promise<OnDeviceAvailability> {
  if (!force && cachedAvailability && Date.now() - cachedAvailability.at < 30_000) return cachedAvailability.value;
  const lm = chromeLanguageModel();
  let value: OnDeviceAvailability = "unsupported";
  if (lm) {
    try {
      value = await lm.availability({ expectedInputs: expected(undefined), expectedOutputs: expected(undefined) });
    } catch {
      value = "unavailable";
    }
  }
  cachedAvailability = { value, at: Date.now() };
  return value;
}

/**
 * Download / prepare the on-device model. MUST be called from a user gesture (button click).
 * onProgress receives 0..1. Resolves to the availability afterwards.
 */
export async function downloadOnDeviceModel(onProgress?: (p: number) => void): Promise<OnDeviceAvailability> {
  const lm = chromeLanguageModel();
  if (!lm) return "unsupported";
  try {
    const session = await lm.create({
      expectedInputs: expected(undefined),
      expectedOutputs: expected(undefined),
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => onProgress?.((e as unknown as { loaded: number }).loaded));
      },
    });
    session.destroy();
  } catch (err) {
    setFirebaseStatus({ lastError: errorMessage(err) });
  }
  return getOnDeviceAvailability(true);
}

// ---------------------------------------------------------------------------------------------------------
// Schema helpers
// ---------------------------------------------------------------------------------------------------------

/** Convert the OpenAPI-style schema (type + nullable) to JSON Schema for Chrome's responseConstraint. */
export function toJsonSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toJsonSchema);
  if (!schema || typeof schema !== "object") return schema;
  const src = schema as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (k === "nullable") continue;
    if (k === "properties" && v && typeof v === "object") {
      out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([pk, pv]) => [pk, toJsonSchema(pv)]));
    } else if (k === "items") {
      out[k] = toJsonSchema(v);
    } else {
      out[k] = v;
    }
  }
  if (out.type === "object" && !("additionalProperties" in out)) out.additionalProperties = false;
  if (src.nullable === true) return { anyOf: [out, { type: "null" }] };
  return out;
}

/** Parse model JSON output (tolerates ```json fences and leading prose). Returns null if not JSON. */
export function parseJsonOutput(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  const body = fenced?.[1] ?? trimmed;
  try {
    return JSON.parse(body);
  } catch {
    const start = body.search(/[{[]/);
    const end = Math.max(body.lastIndexOf("}"), body.lastIndexOf("]"));
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(body.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------
// generate()
// ---------------------------------------------------------------------------------------------------------

let aiInstance: AI | null = null;

function getAiInstance(): AI | null {
  if (aiInstance) return aiInstance;
  const app = getFirebaseApp();
  if (!app) return null;
  // Idempotent: guarantees App Check is attached before the first AI Logic request, even if a caller
  // reaches generate() before initFirebase() ran.
  initAppCheck(app);
  try {
    aiInstance = getAI(app, { backend: new GoogleAIBackend() });
  } catch (err) {
    setFirebaseStatus({ lastError: errorMessage(err) });
    aiInstance = null;
  }
  return aiInstance;
}

/** True when a cloud call can be attempted right now. */
export function isCloudAvailable(): boolean {
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  return online && isCloudPossible(getFirebaseStatus()) && getAiInstance() !== null;
}

function normalise(prompt: PromptInput, opts: GenerateOptions): { system?: string; user: string } {
  if (typeof prompt === "string") return { system: opts.system, user: prompt };
  return { system: prompt.system ?? opts.system, user: prompt.user };
}

function mapSource(s: InferenceSource | undefined, fallback: AiSource): AiSource {
  if (s === InferenceSource.ON_DEVICE) return "on-device";
  if (s === InferenceSource.IN_CLOUD) return "cloud";
  return fallback;
}

function classify(err: unknown): AiErrorInfo {
  const message = errorMessage(err);
  if (err instanceof DOMException && err.name === "AbortError") return { kind: "aborted", message };
  if (err instanceof Error && err.name === "TimeoutError") return { kind: "timeout", message };
  if (err instanceof AIError) {
    if (err.code === "fetch-error" || err.code === "api-not-enabled") return { kind: "cloud-unavailable", message };
    if (err.code === "unsupported") return { kind: "on-device-unavailable", message };
    if (err.code === "response-error" || err.code === "invalid-content") return { kind: "blocked", message };
  }
  return { kind: "failed", message };
}

function timeoutSignal(ms: number, outer?: AbortSignal): { signal: AbortSignal; clear: () => void } {
  const ctrl = new AbortController();
  const timer = setTimeout(() => {
    const e = new Error(`Timed out after ${ms} ms`);
    e.name = "TimeoutError";
    ctrl.abort(e);
  }, ms);
  const onAbort = () => ctrl.abort(outer?.reason);
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    clear: () => {
      clearTimeout(timer);
      outer?.removeEventListener("abort", onAbort);
    },
  };
}

function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

function onDeviceCreateOptions(system: string | undefined, opts: GenerateOptions): LanguageModelCreateOptions {
  const options: LanguageModelCreateOptions = {
    expectedInputs: expected(opts.inputLanguages),
    expectedOutputs: expected(opts.outputLanguages),
  };
  if (system) options.initialPrompts = [{ role: "system", content: [{ type: "text", value: system }] }];
  return options;
}

/** Direct Chrome Prompt API call, used when the Firebase hybrid path cannot run (offline mode). */
async function generateRawOnDevice(
  p: { system?: string; user: string },
  opts: GenerateOptions,
  signal: AbortSignal,
): Promise<GenerateResult> {
  const lm = chromeLanguageModel();
  if (!lm) return { text: "", source: "none", error: { kind: "no-ai", message: "On-device model not supported" } };
  const session = await raceAbort(lm.create({ ...onDeviceCreateOptions(p.system, opts), signal }), signal);
  try {
    const constraint = opts.schema ? (toJsonSchema(opts.schema) as object) : undefined;
    const text = await raceAbort(session.prompt(p.user, { responseConstraint: constraint, signal }), signal);
    return { text, source: "on-device" };
  } finally {
    session.destroy();
  }
}

/** Retired / retiring cloud models never used even if a stale Remote Config default names them. */
const RETIRED_MODEL_RE = /^gemini-(1\.|2\.)/i;

/** Cloud model name from Remote Config, falling back to the SDK default for empty or retired values. */
export function cloudModelName(): string {
  const name = (getConfig().cloud_model || "").trim();
  return name && !RETIRED_MODEL_RE.test(name) ? name : FALLBACK_CLOUD_MODEL;
}

/** One call through Firebase AI Logic (getGenerativeModel with a hybrid mode). Throws on SDK errors. */
async function generateViaSdk(
  ai: AI,
  mode: InferenceMode,
  p: { system?: string; user: string },
  opts: GenerateOptions,
  signal: AbortSignal,
  deviceReady: boolean,
): Promise<GenerateResult> {
  const generationConfig: GenerationConfig = {
    maxOutputTokens: opts.maxOutputTokens ?? 512,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
    ...(opts.schema
      ? { responseMimeType: "application/json", responseSchema: opts.schema as unknown as SchemaRequest }
      : {}),
  };
  const params: HybridParams = {
    mode,
    inCloudParams: {
      model: cloudModelName(),
      generationConfig,
      ...(p.system ? { systemInstruction: p.system } : {}),
    },
    onDeviceParams: {
      createOptions: onDeviceCreateOptions(p.system, opts),
      ...(opts.schema ? { promptOptions: { responseConstraint: toJsonSchema(opts.schema) as object } } : {}),
    },
  };
  const model = getGenerativeModel(ai, params);
  const result = await raceAbort(model.generateContent(p.user, { signal }), signal);
  const text = result.response.text();
  const fallbackSource: AiSource =
    mode === InferenceMode.ONLY_IN_CLOUD
      ? "cloud"
      : mode === InferenceMode.ONLY_ON_DEVICE
        ? "on-device"
        : deviceReady
          ? "on-device"
          : "cloud";
  const source = mapSource(result.response.inferenceSource, fallbackSource);
  if (!text) return { text: "", source, error: { kind: "blocked", message: "Empty response" } };
  return { text, source };
}

/**
 * Run one single-turn generation for `task`. Never throws.
 * Pass `{ system, user }` from renderPrompt(), and the template's output_schema as `schema` for JSON tasks.
 */
export async function generate(task: AiTask, prompt: PromptInput, opts: GenerateOptions = {}): Promise<GenerateResult> {
  const p = normalise(prompt, opts);
  const wantedMode = opts.mode ?? TASK_MODE[task];
  const deviceAvailability = await getOnDeviceAvailability();
  const deviceReady = deviceAvailability === "available";
  const cloudReady = isCloudAvailable() && wantedMode !== InferenceMode.ONLY_ON_DEVICE;
  const deviceAllowed = wantedMode !== InferenceMode.ONLY_IN_CLOUD;

  if (!cloudReady && !(deviceReady && deviceAllowed)) {
    const kind: AiErrorKind = wantedMode === InferenceMode.ONLY_IN_CLOUD ? "cloud-unavailable" : "no-ai";
    return { text: "", source: "none", error: { kind, message: `No model available for ${task}` } };
  }

  const { signal, clear } = timeoutSignal(opts.timeoutMs ?? 60_000, opts.signal);
  const ai = getAiInstance();
  try {
    if (!cloudReady) {
      // Cloud not allowed or not reachable: on-device only. With a Firebase app we still go through
      // Firebase AI Logic (mode ONLY_ON_DEVICE); with no config, talk to Gemini Nano directly.
      if (ai) {
        try {
          return await generateViaSdk(ai, InferenceMode.ONLY_ON_DEVICE, p, opts, signal, true);
        } catch (err) {
          if (signal.aborted) throw err;
          // SDK on-device path refused (e.g. unsupported build): fall through to the raw Prompt API.
        }
      }
      return await generateRawOnDevice(p, opts, signal);
    }
    if (!ai) return await generateRawOnDevice(p, opts, signal);

    // When on-device is not ready, skip the device probe entirely.
    const mode = deviceReady && deviceAllowed ? wantedMode : InferenceMode.ONLY_IN_CLOUD;
    return await generateViaSdk(ai, mode, p, opts, signal, deviceReady);
  } catch (err) {
    const info = classify(signal.aborted && signal.reason instanceof Error ? signal.reason : err);
    if (info.kind === "cloud-unavailable" || info.kind === "failed") setFirebaseStatus({ lastError: info.message });
    // Cloud failed but the device can still answer: one retry on-device.
    if (info.kind === "cloud-unavailable" && deviceReady && deviceAllowed && !signal.aborted) {
      try {
        return await generateRawOnDevice(p, opts, signal);
      } catch (err2) {
        return { text: "", source: "none", error: classify(err2) };
      }
    }
    return { text: "", source: "none", error: info };
  } finally {
    clear();
  }
}
