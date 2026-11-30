import type { CodecErrorCode, EncodeResult, Need, StatusFields } from "../types.ts";
import { CODEC_VERSION, GEOHASH_PRECISION, NEEDS_ORDER, STATES } from "./constants.ts";
import { crcChars } from "./crc.ts";
import { foldName } from "./fold.ts";
import { isGeohash } from "./geohash.ts";
import { formatT, parseIsoToUtcMinute } from "./time.ts";

class EncodeError extends Error {
  readonly code: CodecErrorCode;
  readonly field: keyof StatusFields | "code";
  constructor(code: CodecErrorCode, field: keyof StatusFields | "code", message: string) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

const isAbsent = (v: unknown): boolean => v === undefined || v === null;

function digit(v: unknown, max: number, field: "people" | "injured" | "building"): string | null {
  if (isAbsent(v)) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > max) {
    throw new EncodeError("OUT_OF_RANGE", field, `${field} must be an integer 0-${max}`);
  }
  return String(v);
}

/** Canonicalise needs: dedupe, sort into W F M X C E order. Throws BAD_NEEDS on unknown letters. */
export function canonicalNeeds(needs: unknown): Need[] {
  if (isAbsent(needs)) return [];
  if (!Array.isArray(needs)) throw new EncodeError("BAD_NEEDS", "needs", "needs must be an array");
  for (const n of needs) {
    if (typeof n !== "string" || !(NEEDS_ORDER as readonly string[]).includes(n)) {
      throw new EncodeError("BAD_NEEDS", "needs", `unknown need ${JSON.stringify(n)}`);
    }
  }
  return NEEDS_ORDER.filter((n) => needs.includes(n));
}

/**
 * Append `|C<crc2>` to a prefix. Low-level: does not validate the prefix.
 * Exposed so tooling can build deliberately invalid-but-CRC-correct codes.
 */
export function withCrc(prefix: string): string {
  return `${prefix}|C${crcChars(prefix)}`;
}

/**
 * Encode validated status fields into the one-SMS code.
 * Field order: I1 | state | P | J | B | N | G | T | U | C. Optional fields are omitted when
 * absent/null/empty (needs [] -> no N field; name folding to "" -> no U field).
 * Never throws; returns an error result instead.
 */
export function encodeStatus(fields: StatusFields): EncodeResult {
  try {
    const f = fields as unknown as Record<string, unknown>;
    if (f === null || typeof f !== "object") throw new EncodeError("MALFORMED", "code", "fields must be an object");
    const parts: string[] = [`I${CODEC_VERSION}`];

    if (typeof f.state !== "string" || !(STATES as readonly string[]).includes(f.state)) {
      throw new EncodeError("BAD_STATE", "state", "state must be one of S H T I U");
    }
    parts.push(f.state);

    const p = digit(f.people, 9, "people");
    if (p !== null) parts.push(`P${p}`);
    const j = digit(f.injured, 9, "injured");
    if (j !== null) parts.push(`J${j}`);
    const b = digit(f.building, 3, "building");
    if (b !== null) parts.push(`B${b}`);

    const needs = canonicalNeeds(f.needs);
    if (needs.length > 0) parts.push(`N${needs.join("")}`);

    if (!isAbsent(f.geohash) && f.geohash !== "") {
      const g = f.geohash;
      if (typeof g !== "string" || g.length < GEOHASH_PRECISION || !isGeohash(g)) {
        throw new EncodeError("BAD_GEOHASH", "geohash", "geohash must be >= 7 geohash chars");
      }
      parts.push(`G${g.toLowerCase().slice(0, GEOHASH_PRECISION)}`);
    }

    if (isAbsent(f.t) || f.t === "") throw new EncodeError("MISSING_FIELD", "t", "t is required");
    if (typeof f.t !== "string") throw new EncodeError("BAD_TIME", "t", "t must be an ISO string");
    const minute = parseIsoToUtcMinute(f.t);
    if (!minute) throw new EncodeError("BAD_TIME", "t", "t must be ISO 8601 with Z or offset, 2000-2099 UTC");
    parts.push(`T${formatT(minute)}`);

    if (!isAbsent(f.name)) {
      if (typeof f.name !== "string") throw new EncodeError("BAD_NAME", "name", "name must be a string");
      const name = foldName(f.name);
      if (name !== "") parts.push(`U${name}`);
    }

    return { ok: true, code: withCrc(parts.join("|")) };
  } catch (e) {
    if (e instanceof EncodeError) return { ok: false, error: e.code, field: e.field, message: e.message };
    throw e;
  }
}
