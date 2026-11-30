/**
 * status_extract pipeline: renderPrompt (message fenced as DATA) -> generate (PREFER_ON_DEVICE) ->
 * parseModelJson -> validateStatusFields -> editable draft. The model only proposes fields; the user
 * reviews every one before the deterministic encoder runs.
 */
import {
  NEEDS_ORDER,
  STATES,
  parseModelJson,
  renderPrompt,
  validateStatusFields,
  type BuildingState,
  type Lang,
  type Need,
  type PromptTemplate,
  type StatusFields,
  type StatusState,
} from "@iris/core";
import { generate, type GenerateSource } from "../../firebase/ai.ts";
import { getPrompt } from "../../firebase/prompts.ts";

/** Editable form state. null = not stated / unknown (left out of the code). */
export interface Draft {
  state: StatusState | null;
  people: number | null;
  injured: number | null;
  building: BuildingState | null;
  needs: Need[];
  name: string;
}

export const EMPTY_DRAFT: Draft = { state: null, people: null, injured: null, building: null, needs: [], name: "" };

export type ExtractOutcome =
  | { ok: true; draft: Partial<Draft>; source: Exclude<GenerateSource, "none">; partial: boolean }
  | { ok: false; source: GenerateSource; reason: "no-ai" | "aborted" | "invalid" };

function fieldsToDraft(f: StatusFields, includeState: boolean): Partial<Draft> {
  const d: Partial<Draft> = { needs: [...f.needs] };
  if (includeState) d.state = f.state;
  if (f.people != null) d.people = f.people;
  if (f.injured != null) d.injured = f.injured;
  if (f.building != null) d.building = f.building;
  if (f.name) d.name = f.name;
  return d;
}

/**
 * Validate model output; if some fields are bad, drop just those and keep the rest so the user does not
 * retype everything. Never trusts a location from the model (validator ignores it).
 */
export function draftFromModelValue(value: unknown, now: string): { draft: Partial<Draft>; partial: boolean } | null {
  const first = validateStatusFields(value, { now });
  if (first.ok && first.fields) return { draft: fieldsToDraft(first.fields, true), partial: false };
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;

  const r: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  const bad = new Set(first.errors.map((e) => e.field.split("[")[0] ?? e.field));
  if (bad.has("")) return null;
  const stateOk = !bad.has("state");
  if (!stateOk) r.state = "U"; // placeholder so the rest validates; the user picks the state
  if (bad.has("needs")) {
    const raw = Array.isArray(r.needs) ? r.needs : typeof r.needs === "string" ? r.needs.split("") : [];
    r.needs = raw.filter(
      (n): n is string => typeof n === "string" && (NEEDS_ORDER as readonly string[]).includes(n.trim().toUpperCase()),
    );
  }
  for (const k of bad) if (k !== "state" && k !== "needs") delete r[k];
  if (!Array.isArray(r.needs) && typeof r.needs !== "string") r.needs = [];
  delete r.t; // time is always the send time

  const second = validateStatusFields(r, { now });
  if (!second.ok || !second.fields) return null;
  return { draft: fieldsToDraft(second.fields, stateOk), partial: true };
}

export async function extractStatus(message: string, lang: Lang, now: string, signal?: AbortSignal): Promise<ExtractOutcome> {
  // Remote Config template when newer and valid, else spec/prompts/status_extract.json.
  const TEMPLATE: PromptTemplate = getPrompt("status_extract");
  let prompt: { system: string; user: string };
  try {
    prompt = renderPrompt(TEMPLATE, { lang, message });
  } catch {
    return { ok: false, source: "none", reason: "invalid" };
  }
  const res = await generate("status_extract", prompt, {
    schema: TEMPLATE.output_schema,
    maxOutputTokens: 256,
    temperature: 0,
    timeoutMs: 45_000,
    signal,
  });
  if (res.source === "none") {
    return { ok: false, source: "none", reason: res.error?.kind === "aborted" ? "aborted" : "no-ai" };
  }
  const parsed = parseModelJson(res.text);
  if (!parsed.ok) return { ok: false, source: res.source, reason: "invalid" };
  // Models sometimes copy the timestamp; the composer always uses the send time.
  const value =
    parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)
      ? { ...(parsed.value as Record<string, unknown>), t: undefined }
      : parsed.value;
  const out = draftFromModelValue(value, now);
  if (!out) return { ok: false, source: res.source, reason: "invalid" };
  return { ok: true, draft: out.draft, source: res.source, partial: out.partial };
}

/** Turn the reviewed draft into validated StatusFields (or null if no state chosen / invalid). */
export function draftToFields(d: Draft, now: string, geohash: string | null) {
  if (!d.state || !(STATES as readonly string[]).includes(d.state)) return null;
  const raw: Record<string, unknown> = { state: d.state, needs: d.needs, t: now };
  if (d.people != null) raw.people = d.people;
  if (d.injured != null) raw.injured = d.injured;
  if (d.building != null) raw.building = d.building;
  if (d.name.trim()) raw.name = d.name;
  return validateStatusFields(raw, { now, geohash });
}
