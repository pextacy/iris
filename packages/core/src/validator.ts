import type { BuildingState, Need, StatusFields, StatusState } from "./types.ts";
import { GEOHASH_PRECISION, NEEDS_ORDER, STATES } from "./codec/constants.ts";
import { foldName } from "./codec/fold.ts";
import { isGeohash } from "./codec/geohash.ts";
import { parseIsoToUtcMinute, toIso } from "./codec/time.ts";

export interface ValidationError {
  /** Field path, e.g. "people", "needs[2]", "t". */
  field: string;
  /** Machine code, aligned with codec error codes where applicable (OUT_OF_RANGE, BAD_STATE, ...). */
  code: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  /** Present when ok: normalised fields ready for encodeStatus (needs canonical, name folded, t UTC minute ISO). */
  fields?: StatusFields;
  errors: ValidationError[];
}

const isAbsent = (v: unknown): boolean => v === undefined || v === null;

/**
 * Accept a JSON integer, or a string holding only a decimal integer (small models sometimes quote numbers).
 * Returns undefined when absent, NaN when present but not an integer.
 */
function toInt(v: unknown): number | undefined {
  if (isAbsent(v)) return undefined;
  if (typeof v === "number") return Number.isInteger(v) ? v : NaN;
  if (typeof v === "string") {
    const s = v.trim();
    if (s === "" || s.toLowerCase() === "null") return undefined;
    return /^[0-9]{1,3}$/.test(s) ? Number(s) : NaN;
  }
  return NaN;
}

/**
 * Validate untrusted input (typically model JSON output for spec/prompts/status_extract.json) into StatusFields.
 * Rules: state in S H T I U; people/injured integer 0-9 or null; building integer 0-3 or null;
 * needs array of W F M X C E (deduped, canonical order); geohash only if provided by the app (never from the model);
 * t ISO 8601 (defaults to `now` when the caller passes it); name folded with foldName (max 12).
 * Unknown keys are ignored. Never throws.
 *
 * Leniency (model output only, never widens ranges): state and need letters are trimmed and
 * case-insensitive; integers may arrive as digit strings; needs may be a single string such as "WF".
 * Out-of-range values are rejected (never clamped). Any `geohash` key in `raw` is ignored; pass
 * `opts.geohash` for a location the user added in the app.
 *
 * @param raw untrusted value (already JSON-parsed)
 * @param opts.now ISO time used when `t` is missing (composer sets the send time)
 * @param opts.geohash app-provided geohash (>= 7 geohash chars; stored lowercase, first 7 chars)
 */
export function validateStatusFields(
  raw: unknown,
  opts?: { now?: string; geohash?: string | null },
): ValidationResult {
  const errors: ValidationError[] = [];
  const err = (field: string, code: string, message: string): void => {
    errors.push({ field, code, message });
  };

  try {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
      return { ok: false, errors: [{ field: "", code: "MALFORMED", message: "status must be a JSON object" }] };
    }
    const r = raw as Record<string, unknown>;

    // state
    let state: StatusState | undefined;
    if (isAbsent(r.state)) {
      err("state", "MISSING_FIELD", "state is required");
    } else if (typeof r.state !== "string") {
      err("state", "BAD_STATE", "state must be one of S H T I U");
    } else {
      const s = r.state.trim().toUpperCase();
      if ((STATES as readonly string[]).includes(s)) state = s as StatusState;
      else err("state", "BAD_STATE", "state must be one of S H T I U");
    }

    // people / injured / building
    const intField = (key: "people" | "injured" | "building", max: number): number | undefined => {
      const n = toInt(r[key]);
      if (n === undefined) return undefined;
      if (Number.isNaN(n) || n < 0 || n > max) {
        err(key, "OUT_OF_RANGE", `${key} must be an integer 0-${max} or null`);
        return undefined;
      }
      return n;
    };
    const people = intField("people", 9);
    const injured = intField("injured", 9);
    const building = intField("building", 3) as BuildingState | undefined;

    // needs
    let needs: Need[] = [];
    if (!isAbsent(r.needs)) {
      let list: unknown[] | null = null;
      if (Array.isArray(r.needs)) list = r.needs;
      else if (typeof r.needs === "string") list = Array.from(r.needs.replace(/[\s,]+/g, ""));
      if (list === null) {
        err("needs", "BAD_NEEDS", "needs must be an array of W F M X C E");
      } else {
        const seen = new Set<Need>();
        list.forEach((n, i) => {
          const letter = typeof n === "string" ? n.trim().toUpperCase() : null;
          if (letter !== null && (NEEDS_ORDER as readonly string[]).includes(letter)) seen.add(letter as Need);
          else err(`needs[${i}]`, "BAD_NEEDS", `unknown need ${safeJson(n)}`);
        });
        needs = NEEDS_ORDER.filter((n) => seen.has(n));
      }
    }

    // geohash: app-provided only
    let geohash: string | undefined;
    const g = opts?.geohash;
    if (!isAbsent(g) && g !== "") {
      if (typeof g === "string" && g.length >= GEOHASH_PRECISION && isGeohash(g)) {
        geohash = g.toLowerCase().slice(0, GEOHASH_PRECISION);
      } else {
        err("geohash", "BAD_GEOHASH", "geohash must be at least 7 geohash characters");
      }
    }

    // t
    let t: string | undefined;
    const rawT = isAbsent(r.t) || r.t === "" ? undefined : r.t;
    if (rawT !== undefined) {
      const m = typeof rawT === "string" ? parseIsoToUtcMinute(rawT.trim()) : null;
      if (m) t = toIso(m);
      else err("t", "BAD_TIME", "t must be ISO 8601 with Z or an offset, years 2000-2099 UTC");
    } else if (opts?.now !== undefined && opts.now !== "") {
      const m = parseIsoToUtcMinute(opts.now);
      if (m) t = toIso(m);
      else err("t", "BAD_TIME", "opts.now must be ISO 8601 with Z or an offset, years 2000-2099 UTC");
    } else {
      err("t", "MISSING_FIELD", "t is required");
    }

    // name
    let name: string | undefined;
    if (!isAbsent(r.name)) {
      if (typeof r.name !== "string") {
        err("name", "BAD_NAME", "name must be a string or null");
      } else {
        const folded = foldName(r.name);
        if (folded !== "") name = folded;
      }
    }

    if (errors.length > 0 || state === undefined || t === undefined) {
      return { ok: false, errors };
    }

    // Key order mirrors the decoder output: state, people?, injured?, building?, needs, geohash?, t, name?
    const fields = {
      state,
      ...(people !== undefined ? { people } : {}),
      ...(injured !== undefined ? { injured } : {}),
      ...(building !== undefined ? { building } : {}),
      needs,
      ...(geohash !== undefined ? { geohash } : {}),
      t,
      ...(name !== undefined ? { name } : {}),
    } satisfies StatusFields;
    return { ok: true, fields, errors: [] };
  } catch (e) {
    return {
      ok: false,
      errors: [...errors, { field: "", code: "MALFORMED", message: `validation failed: ${String(e)}` }],
    };
  }
}

function safeJson(v: unknown): string {
  try {
    const s = JSON.stringify(v);
    if (s === undefined) return String(v);
    return s.length > 40 ? s.slice(0, 40) + "..." : s;
  } catch {
    return "?";
  }
}

export type ParseJsonResult = { ok: true; value: unknown } | { ok: false; error: string };

/** Hard cap on the text we scan; model outputs are small (<= a few KB). */
const MAX_PARSE_CHARS = 200_000;

function tryParse(s: string): { ok: true; value: unknown } | null {
  try {
    return { ok: true, value: JSON.parse(s) as unknown };
  } catch {
    return null;
  }
}

/**
 * From `start` (a `{` or `[`), return the index just past the matching close bracket, honouring JSON
 * string literals and escapes. Returns -1 when unbalanced or mismatched.
 */
function balancedEnd(text: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") {
      if (stack.pop() !== ch) return -1;
      if (stack.length === 0) return i + 1;
    }
  }
  return -1;
}

/** First balanced top-level JSON object/array in `text` that parses. */
function extractFirstJson(text: string): { ok: true; value: unknown } | null {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== "{" && ch !== "[") continue;
    const end = balancedEnd(text, i);
    if (end === -1) continue;
    const parsed = tryParse(text.slice(i, end));
    if (parsed && parsed.value !== null && typeof parsed.value === "object") return parsed;
  }
  return null;
}

/**
 * Parse model output text as JSON. Tolerates surrounding prose and ```json fences by extracting the first
 * balanced top-level JSON object/array. Never evaluates code. Never throws.
 *
 * Order: (1) whole text (BOM and whitespace trimmed) as JSON; (2) contents of each ``` fenced block;
 * (3) first balanced `{...}` / `[...]` anywhere in the text that parses. Bare scalars are accepted only
 * in step (1).
 */
export function parseModelJson(text: string): ParseJsonResult {
  try {
    if (typeof text !== "string") return { ok: false, error: "model output is not a string" };
    let s = text.replace(/^﻿/, "").trim();
    if (s === "") return { ok: false, error: "empty model output" };
    if (s.length > MAX_PARSE_CHARS) s = s.slice(0, MAX_PARSE_CHARS);

    const whole = tryParse(s);
    if (whole) return whole;

    const fenceRe = /```[ \t]*([A-Za-z0-9_-]*)[ \t]*\r?\n?([\s\S]*?)```/g;
    for (let m = fenceRe.exec(s); m !== null; m = fenceRe.exec(s)) {
      const body = (m[2] ?? "").trim();
      if (body === "") continue;
      const direct = tryParse(body);
      if (direct && direct.value !== null && typeof direct.value === "object") return direct;
      const inner = extractFirstJson(body);
      if (inner) return inner;
    }

    const found = extractFirstJson(s);
    if (found) return found;
    return { ok: false, error: "no JSON object found in model output" };
  } catch (e) {
    return { ok: false, error: `could not parse model output: ${String(e)}` };
  }
}
