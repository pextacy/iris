import type { BuildingState, CodecErrorCode, DecodeResult, Need, StatusFields, StatusState } from "../types.ts";
import { BASE32_ALPHABET, FIELD_ORDER, GEOHASH_ALPHABET, NEEDS_ORDER, STATES } from "./constants.ts";
import { asciiUpper, crcChars } from "./crc.ts";
import { encodeStatus } from "./encode.ts";
import { parseT, toIso } from "./time.ts";

const fail = (error: CodecErrorCode, message: string): DecodeResult => ({ ok: false, error, message });

const isAlnum = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z0-9]$/.test(c);
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";
const isB32 = (c: string | undefined): boolean => c !== undefined && c.length === 1 && BASE32_ALPHABET.includes(asciiUpper(c));

/** Whitespace normalisation step: whitespace runs touching a `|` are removed. */
export function normalizeSeparators(text: string): string {
  return text.replace(/[ \t\r\n ]*\|[ \t\r\n ]*/g, "|");
}

interface Candidate {
  version: string;
  /** Text between the version digits and `|C` (empty or starting with `|`). */
  body: string;
  crc: string;
}

/** Find all code candidates in normalised text, left to right (see schema.json#/decoder/scan). */
function findCandidates(s: string): Candidate[] {
  const out: Candidate[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "I" && s[i] !== "i") continue;
    if (i > 0 && isAlnum(s[i - 1])) continue;
    let k = i + 1;
    while (k < s.length && k - (i + 1) < 3 && isDigit(s[k])) k++;
    if (k === i + 1 || s[k] !== "|") continue;
    for (let j = k; j < s.length; j++) {
      const c = s[j];
      if (c === "\n" || c === "\r") break;
      if (
        c === "|" &&
        (s[j + 1] === "C" || s[j + 1] === "c") &&
        isB32(s[j + 2]) &&
        isB32(s[j + 3]) &&
        !isAlnum(s[j + 4])
      ) {
        out.push({ version: s.slice(i + 1, k), body: s.slice(k, j), crc: s.slice(j + 2, j + 4) });
        break;
      }
    }
  }
  return out;
}

const NAME_RE = /^[A-Za-z0-9.-](?:[A-Za-z0-9 .-]{0,10}[A-Za-z0-9.-])?$/;

function decodeCandidate(c: Candidate): DecodeResult {
  if (c.version !== "1") return fail("UNKNOWN_VERSION", `unsupported codec version I${c.version}`);
  const prefix = `I${c.version}${c.body}`;
  if (!/^[\x20-\x7e]*$/.test(prefix)) return fail("MALFORMED", "non-ASCII character inside code");
  if (crcChars(prefix) !== asciiUpper(c.crc)) return fail("BAD_CRC", "checksum mismatch");

  const parts = c.body === "" ? [] : c.body.slice(1).split("|");
  if (parts.length === 0) return fail("MISSING_FIELD", "state is missing");
  const stateRaw = parts[0]!;
  const state = asciiUpper(stateRaw);
  if (stateRaw.length !== 1 || !(STATES as readonly string[]).includes(state)) {
    return fail("BAD_STATE", `bad state ${JSON.stringify(stateRaw)}`);
  }

  const fields: StatusFields = { state: state as StatusState, needs: [], t: "" };
  let last = -1;
  let haveT = false;
  for (const part of parts.slice(1)) {
    if (part.length === 0) return fail("MALFORMED", "empty field");
    const tag = asciiUpper(part[0]!);
    const idx = (FIELD_ORDER as readonly string[]).indexOf(tag);
    if (idx < 0) return fail("MALFORMED", `unknown field tag ${JSON.stringify(part[0])}`);
    if (idx <= last) return fail("MALFORMED", `field ${tag} out of order or repeated`);
    last = idx;
    const v = part.slice(1);
    switch (tag) {
      case "P":
      case "J":
        if (!/^[0-9]$/.test(v)) return fail("OUT_OF_RANGE", `${tag} must be 0-9`);
        if (tag === "P") fields.people = +v; else fields.injured = +v;
        break;
      case "B":
        if (!/^[0-3]$/.test(v)) return fail("OUT_OF_RANGE", "B must be 0-3");
        fields.building = +v as BuildingState;
        break;
      case "N": {
        const letters = asciiUpper(v);
        if (letters.length === 0) return fail("BAD_NEEDS", "empty needs");
        const seen = new Set<string>();
        for (const l of letters) {
          if (!(NEEDS_ORDER as readonly string[]).includes(l) || seen.has(l)) {
            return fail("BAD_NEEDS", `bad or repeated need ${JSON.stringify(l)}`);
          }
          seen.add(l);
        }
        fields.needs = NEEDS_ORDER.filter((n) => seen.has(n)) as Need[];
        break;
      }
      case "G": {
        const g = v.toLowerCase();
        if (g.length !== 7 || [...g].some((ch) => !GEOHASH_ALPHABET.includes(ch))) {
          return fail("BAD_GEOHASH", "G must be 7 geohash chars");
        }
        fields.geohash = g;
        break;
      }
      case "T": {
        const m = parseT(v);
        if (!m) return fail("BAD_TIME", "T must be a valid yyMMddHHmm UTC time");
        fields.t = toIso(m);
        haveT = true;
        break;
      }
      case "U":
        if (!NAME_RE.test(v) || v.includes("  ")) return fail("BAD_NAME", "U must be 1-12 chars of [A-Za-z0-9 .-]");
        fields.name = v;
        break;
    }
  }
  if (!haveT) return fail("MISSING_FIELD", "T is required");

  // Canonical key order: state, people, injured, building, needs, geohash, t, name.
  const out: StatusFields = { state: fields.state } as StatusFields;
  if (fields.people != null) out.people = fields.people;
  if (fields.injured != null) out.injured = fields.injured;
  if (fields.building != null) out.building = fields.building;
  out.needs = fields.needs;
  if (fields.geohash != null) out.geohash = fields.geohash;
  out.t = fields.t;
  if (fields.name != null) out.name = fields.name;

  const enc = encodeStatus(out);
  if (!enc.ok) return fail(enc.error, enc.message); // unreachable for valid fields
  return { ok: true, fields: out, code: enc.code };
}

/**
 * Decode the first valid status code found in `text` (may be a whole SMS with other words around it,
 * lowercase, or with whitespace/newlines around `|`). If candidates exist but none is valid, returns the
 * error of the leftmost candidate. If no candidate exists, returns NOT_FOUND.
 */
export function decodeStatus(text: string): DecodeResult {
  const candidates = findCandidates(normalizeSeparators(text));
  let first: DecodeResult | null = null;
  for (const c of candidates) {
    const r = decodeCandidate(c);
    if (r.ok) return r;
    first ??= r;
  }
  return first ?? fail("NOT_FOUND", "no status code found");
}

/** Decode every valid status code in `text`, left to right (invalid candidates are skipped). */
export function decodeAll(text: string): Extract<DecodeResult, { ok: true }>[] {
  const out: Extract<DecodeResult, { ok: true }>[] = [];
  for (const c of findCandidates(normalizeSeparators(text))) {
    const r = decodeCandidate(c);
    if (r.ok) out.push(r);
  }
  return out;
}
