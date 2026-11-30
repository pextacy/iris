/**
 * Digest and translate calls. Both are PREFER_IN_CLOUD (TASK_MODE in src/firebase/ai.ts). User text goes
 * into the prompts only as fenced DATA via renderPrompt; output is validated in logic.ts.
 */
import { renderPrompt, type Lang, type PromptTemplate } from "@iris/core";
import { generate, type AiErrorKind, type GenerateSource } from "../../firebase/ai.ts";
import { getPrompt } from "../../firebase/prompts.ts";
import {
  MAX_ANNOUNCEMENT_CHARS,
  MAX_SOURCE_CHARS,
  MAX_TRANSLATE_CHARS,
  PROMPT_LANG_NAME,
  parseDigestOutput,
  parseTranslateOutput,
  type DigestParsed,
  type TargetLanguage,
  type TranslationParsed,
} from "./logic.ts";

export type RunFailure = { ok: false; kind: AiErrorKind | "invalid-output" | "prompt-error"; source: GenerateSource };

export type DigestRun = ({ ok: true; source: Exclude<GenerateSource, "none"> } & DigestParsed) | RunFailure;
export type TranslateRun = ({ ok: true; source: Exclude<GenerateSource, "none"> } & TranslationParsed) | RunFailure;

export async function runDigest(
  announcement: string,
  opts: { lang: Lang; source: string; signal?: AbortSignal },
): Promise<DigestRun> {
  const text = announcement.slice(0, MAX_ANNOUNCEMENT_CHARS);
  const DIGEST_PROMPT: PromptTemplate = getPrompt("digest");
  let prompt: { system: string; user: string };
  try {
    prompt = renderPrompt(DIGEST_PROMPT, {
      lang: PROMPT_LANG_NAME[opts.lang],
      source: opts.source.trim().slice(0, MAX_SOURCE_CHARS) || "not given",
      announcement: text,
    });
  } catch {
    return { ok: false, kind: "prompt-error", source: "none" };
  }
  const res = await generate("digest", prompt, {
    schema: DIGEST_PROMPT.output_schema,
    maxOutputTokens: 512,
    temperature: 0.2,
    timeoutMs: 90_000,
    signal: opts.signal,
  });
  if (res.source === "none") return { ok: false, kind: res.error?.kind ?? "failed", source: "none" };
  const parsed = parseDigestOutput(res.text, text);
  if (!parsed) return { ok: false, kind: "invalid-output", source: res.source };
  return { ok: true, source: res.source, ...parsed };
}

export async function runTranslate(
  input: string,
  opts: { target: TargetLanguage; signal?: AbortSignal },
): Promise<TranslateRun> {
  const text = input.slice(0, MAX_TRANSLATE_CHARS);
  const TRANSLATE_PROMPT: PromptTemplate = getPrompt("translate");
  let prompt: { system: string; user: string };
  try {
    prompt = renderPrompt(TRANSLATE_PROMPT, {
      source_lang: "auto-detect",
      target_lang: opts.target.prompt,
      text,
    });
  } catch {
    return { ok: false, kind: "prompt-error", source: "none" };
  }
  const res = await generate("translate", prompt, {
    schema: TRANSLATE_PROMPT.output_schema,
    maxOutputTokens: 1024,
    temperature: 0.1,
    timeoutMs: 60_000,
    signal: opts.signal,
  });
  if (res.source === "none") return { ok: false, kind: res.error?.kind ?? "failed", source: "none" };
  const parsed = parseTranslateOutput(res.text, text);
  if (!parsed) return { ok: false, kind: "invalid-output", source: res.source };
  return { ok: true, source: res.source, ...parsed };
}
