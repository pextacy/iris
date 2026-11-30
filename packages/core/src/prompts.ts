import type { Passage } from "./types.ts";

/** Prompt template as stored in spec/prompts/<id>.json (also served via Remote Config). */
export interface PromptTemplate {
  id: "status_extract" | "guide_answer" | "guide_explain" | "triage" | "digest" | "translate";
  version: string;
  system: string;
  user_template: string;
  /**
   * OpenAPI-style schema subset that maps 1:1 onto Firebase AI Logic `Schema`: type (single string),
   * nullable, properties, required, enum, items, minimum, maximum, maxLength, maxItems.
   */
  output_schema?: Record<string, unknown>;
}

/** Variables for rendering. Plain vars fill `{{name}}`; data vars fill `{{data:name}}` inside a fence. */
export type PromptVars = Record<string, string>;

/** Fence markers wrapping untrusted data. */
export const DATA_FENCE_OPEN = "<<<DATA name=";
export const DATA_FENCE_CLOSE = "<<<END DATA>>>";

/** Look-alikes of `<` a model might read as a fence bracket; folded to `<` before neutralising. */
const LT_LOOKALIKES = /[＜﹤‹〈⟨〈❮˂]/gu;

/** Control chars other than TAB and LF (CR is normalised separately). Also bidi overrides/isolates. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/gu;

/**
 * Make `value` unable to open or close a data fence: normalise newlines, drop control/bidi characters,
 * fold `<` look-alikes, then break every `<<<` run until none remain.
 */
function neutralise(value: string): string {
  let s = String(value).replace(/\r\n?/g, "\n").replace(CONTROL_CHARS, "").replace(LT_LOOKALIKES, "<");
  // Also break `<` separated by zero-width chars, e.g. "<​<<".
  s = s.replace(/<[​-‍⁠﻿]+(?=<)/gu, "<");
  while (s.includes("<<<")) s = s.replace(/<<</g, "< < <");
  return s;
}

/** Fence names are restricted to [A-Za-z0-9_-] so they cannot inject markup into the open marker. */
function safeName(name: string): string {
  const n = String(name).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 40);
  return n === "" ? "data" : n;
}

/**
 * Wrap untrusted text as a fenced data block:
 * `<<<DATA name=<name>>>>\n<value>\n<<<END DATA>>>`.
 * Any occurrence of `<<<` inside value is replaced with `< < <` so data cannot close the fence.
 * (Look-alike `<` characters, zero-width joiners between `<`, control and bidi characters are
 * normalised first so they cannot be used to smuggle a fence marker.)
 */
export function fenceData(name: string, value: string): string {
  return `${DATA_FENCE_OPEN}${safeName(name)}>>>\n${neutralise(value ?? "")}\n${DATA_FENCE_CLOSE}`;
}

/** Plain (trusted, inline) values: neutralised like data and kept on one line. */
function plainValue(value: string): string {
  return neutralise(value).replace(/\n+/g, " ");
}

const PLACEHOLDER = /\{\{\s*(data:)?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/**
 * Render a template. `{{name}}` -> vars[name] (plain, trusted app values such as lang or today);
 * `{{data:name}}` -> fenceData(name, vars[name]) (untrusted: messages, user text, passages, announcements).
 * Placeholders are substituted in BOTH `system` and `user_template` (data vars only appear in user_template).
 * Missing variables throw. Returns system and user strings.
 *
 * Substitution is single-pass: `{{...}}` text inside a value is never expanded. A `{{data:...}}`
 * placeholder in `system` throws (untrusted data must never land in the system instruction).
 * Plain values are also fence-neutralised and newline-collapsed, since some (e.g. digest `source`)
 * originate from the user.
 */
export function renderPrompt(template: PromptTemplate, vars: PromptVars): { system: string; user: string } {
  if (!template || typeof template.system !== "string" || typeof template.user_template !== "string") {
    throw new Error("renderPrompt: invalid template");
  }
  const v = vars ?? {};
  const fill = (text: string, where: "system" | "user"): string =>
    text.replace(PLACEHOLDER, (_m, data: string | undefined, name: string) => {
      if (!Object.prototype.hasOwnProperty.call(v, name) || v[name] === undefined || v[name] === null) {
        throw new Error(`renderPrompt(${template.id}): missing variable "${name}"`);
      }
      const value = String(v[name]);
      if (data) {
        if (where === "system") {
          throw new Error(`renderPrompt(${template.id}): data variable "${name}" not allowed in system`);
        }
        return fenceData(name, value);
      }
      return plainValue(value);
    });
  return { system: fill(template.system, "system"), user: fill(template.user_template, "user") };
}

/**
 * Format passages for the guide_answer `{{data:passages}}` variable: one per line as `[id] text`
 * (inner newlines collapsed to spaces so each passage stays on its line).
 */
export function formatPassagesForPrompt(passages: Passage[]): string {
  return (passages ?? [])
    .map((p) => `[${String(p.id).replace(/[\[\]\s]/g, "")}] ${String(p.text).replace(/\s*\n\s*/g, " ").trim()}`)
    .join("\n");
}
