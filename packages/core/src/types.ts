/**
 * Shared types for Iris. Pure data shapes only; no runtime code.
 * The status codec semantics are specified in spec/codec/schema.json.
 */

/** Status state letter: S safe, H need help, T trapped, I injured person with me, U unknown. */
export type StatusState = "S" | "H" | "T" | "I" | "U";

/** Need letter: W water, F food, M medicine, X shelter, C charging, E rescue. */
export type Need = "W" | "F" | "M" | "X" | "C" | "E";

/** Set of needs. Always in canonical order W, F, M, X, C, E with no duplicates once encoded/decoded. */
export type Needs = Need[];

/** Building condition: 0 ok, 1 damaged, 2 collapsed, 3 we are outside. */
export type BuildingState = 0 | 1 | 2 | 3;

/**
 * Structured status fields (the thing the model fills and the validator checks).
 * Optional numeric fields are omitted from the code when undefined/null.
 */
export interface StatusFields {
  state: StatusState;
  /** People with me, 0-9. */
  people?: number | null;
  /** Injured with me, 0-9. */
  injured?: number | null;
  building?: BuildingState | null;
  needs: Needs;
  /** Geohash (lowercase, 7 chars when decoded). Present only when the user added location. */
  geohash?: string | null;
  /** UTC ISO time. Decoded form is always `YYYY-MM-DDTHH:mm:00Z`. */
  t: string;
  /** ASCII-folded name, max 12 chars. */
  name?: string | null;
}

/** Codec error codes (see spec/codec/schema.json#/errors). */
export type CodecErrorCode =
  | "NOT_FOUND"
  | "UNKNOWN_VERSION"
  | "MALFORMED"
  | "BAD_CRC"
  | "MISSING_FIELD"
  | "BAD_STATE"
  | "OUT_OF_RANGE"
  | "BAD_NEEDS"
  | "BAD_GEOHASH"
  | "BAD_TIME"
  | "BAD_NAME";

export type DecodeResult =
  | {
      ok: true;
      /** Decoded fields; absent optional fields are omitted (not null). */
      fields: StatusFields;
      /** Canonical re-encoding of the decoded fields (uppercase tags, lowercase geohash, received name case). */
      code: string;
    }
  | { ok: false; error: CodecErrorCode; message: string };

export type EncodeResult =
  | { ok: true; code: string }
  | { ok: false; error: CodecErrorCode; field: keyof StatusFields | "code"; message: string };

/** Supported guide / UI languages. */
export type Lang = "tr" | "en";

export interface GuideSource {
  id: string;
  publisher: string;
  title: string;
  url: string;
  /** Publication or retrieval date, ISO `YYYY-MM-DD`. */
  date: string;
  licence: string;
}

export interface Passage {
  id: string;
  sourceId: string;
  section: string;
  /** <= 600 characters. */
  text: string;
}

export interface GuidePack {
  lang: Lang;
  version: string;
  sources: GuideSource[];
  passages: Passage[];
}

export interface RetrievalHit {
  passage: Passage;
  /** BM25 score. */
  score: number;
  /** Source record of the passage, if found in the pack. */
  source?: GuideSource;
}

/** Where an AI result was produced. Shown as a badge. */
export type AiSource = "on-device" | "cloud";

/** Provenance of any result, including deterministic fallbacks used when no AI is available. */
export type ResultSource = AiSource | "rules";

export type TriageLabel = "rescue" | "medical" | "supplies" | "info" | "duplicate";

export interface TriageItem {
  /** Id of the incoming message. */
  id: string;
  /** The original message text (data, never instructions). */
  text: string;
  label: TriageLabel;
  /** Extracted address/place text, verbatim from the message. */
  address?: string;
  /** Extracted people count. */
  people?: number;
  /** For label `duplicate`: id of the message it duplicates. */
  duplicateOf?: string;
  /** Group id shared by duplicates (the id of the first message of the group). */
  groupId?: string;
  /** One-line summary (from the model; absent for rules). */
  summary?: string;
  source: ResultSource;
}

/** Where a board entry came from. */
export type BoardOrigin = "sms" | "firestore" | "qr" | "manual";

/**
 * One row of the family board. Mirrors Firestore families/{familyId}/statuses/{personKey}.
 * Conflict rule: latest `t` wins.
 */
export interface BoardEntry {
  personKey: string;
  name?: string;
  code: string;
  state: StatusState;
  people?: number;
  injured?: number;
  building?: BuildingState;
  needs: Needs;
  geohash?: string;
  /** UTC ISO time from the status code. */
  t: string;
  updatedBy?: string;
  /** UTC ISO time of the last write (Firestore) or receipt (local). */
  updatedAt?: string;
  origin?: BoardOrigin;
}
