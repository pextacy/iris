/**
 * Local persistence for the family board. Everything here works with no network: the board, the
 * per-person history, the last invalid codes and the joined family live in localStorage (wrapped so a
 * blocked storage never throws). Firestore, when available, only adds rows on top of this.
 */
import {
  decodeStatus,
  isGeohash,
  STATES,
  type BoardEntry,
  type BoardHistory,
  type DecodeResult,
  type InvalidCode,
} from "@iris/core";
import { readLocal, writeLocal } from "../../firebase/storage.ts";

export const BOARD_KEYS = {
  board: "iris.board.v1",
  family: "iris.family.v1",
  /** Written by the compose feature after the user prepares a status (handoff). */
  lastStatus: "iris.lastStatus",
} as const;

export interface StoredBoard {
  entries: BoardEntry[];
  history: BoardHistory;
  invalid: InvalidCode[];
}

export interface StoredFamily {
  id: string;
  name: string;
}

const EMPTY: StoredBoard = { entries: [], history: {}, invalid: [] };

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Re-validate a stored row through the codec: the code is the source of truth, so a tampered or
 * outdated localStorage value can never produce a row the codec would not.
 */
function reviveEntry(v: unknown): BoardEntry | null {
  if (!isRecord(v) || typeof v.code !== "string" || typeof v.personKey !== "string") return null;
  const r = decodeStatus(v.code);
  if (!r.ok) return null;
  const f = r.fields;
  const e: BoardEntry = { personKey: v.personKey, code: r.code, state: f.state, needs: [...f.needs], t: f.t };
  if (f.name) e.name = f.name;
  if (f.people != null) e.people = f.people;
  if (f.injured != null) e.injured = f.injured;
  if (f.building != null) e.building = f.building;
  if (f.geohash && isGeohash(f.geohash)) e.geohash = f.geohash;
  if (typeof v.updatedAt === "string") e.updatedAt = v.updatedAt;
  if (typeof v.updatedBy === "string") e.updatedBy = v.updatedBy;
  if (v.origin === "sms" || v.origin === "firestore" || v.origin === "qr" || v.origin === "manual") e.origin = v.origin;
  return STATES.includes(e.state) ? e : null;
}

function reviveHistory(v: unknown): BoardHistory {
  const out: BoardHistory = {};
  if (!isRecord(v)) return out;
  for (const [k, h] of Object.entries(v)) {
    if (!isRecord(h) || typeof h.count !== "number" || !Array.isArray(h.codes)) continue;
    out[k] = { count: h.count, codes: h.codes.filter((c): c is string => typeof c === "string") };
  }
  return out;
}

function reviveInvalid(v: unknown): InvalidCode[] {
  if (!Array.isArray(v)) return [];
  const out: InvalidCode[] = [];
  for (const i of v) {
    if (!isRecord(i) || typeof i.snippet !== "string" || typeof i.error !== "string") continue;
    out.push({
      messageIndex: typeof i.messageIndex === "number" ? i.messageIndex : 0,
      snippet: i.snippet.slice(0, 80),
      error: i.error as InvalidCode["error"],
      message: typeof i.message === "string" ? i.message : "",
    });
  }
  return out.slice(-50);
}

export function loadBoard(): StoredBoard {
  const data = parseJson(readLocal(BOARD_KEYS.board));
  if (!isRecord(data)) return { ...EMPTY };
  const entries = Array.isArray(data.entries)
    ? data.entries.map(reviveEntry).filter((e): e is BoardEntry => e !== null)
    : [];
  return { entries, history: reviveHistory(data.history), invalid: reviveInvalid(data.invalid) };
}

export function saveBoard(b: StoredBoard): void {
  writeLocal(BOARD_KEYS.board, JSON.stringify({ entries: b.entries, history: b.history, invalid: b.invalid.slice(-50) }));
}

/** Firestore auto ids are 20 alphanumerics; accept 10-40 to be lenient. */
export const FAMILY_ID_RE = /^[A-Za-z0-9]{10,40}$/;

/** Pull a family id out of whatever the user pasted (bare id, or an invite text containing it). */
export function extractFamilyId(input: string): string | null {
  const trimmed = input.trim();
  if (FAMILY_ID_RE.test(trimmed)) return trimmed;
  const tokens = trimmed.match(/[A-Za-z0-9]{10,40}/g) ?? [];
  // Prefer a 20-char token (Firestore auto id), else the longest one.
  const exact = tokens.find((t) => t.length === 20);
  if (exact) return exact;
  return tokens.sort((a, b) => b.length - a.length)[0] ?? null;
}

export function loadFamily(): StoredFamily | null {
  const data = parseJson(readLocal(BOARD_KEYS.family));
  if (!isRecord(data) || typeof data.id !== "string" || !FAMILY_ID_RE.test(data.id)) return null;
  const name = typeof data.name === "string" ? data.name.slice(0, 60) : "";
  return { id: data.id, name };
}

export function saveFamily(f: StoredFamily | null): void {
  writeLocal(BOARD_KEYS.family, f ? JSON.stringify(f) : null);
}

/**
 * Read the composer's handoff. Accepted shapes (tolerant on purpose, the compose agent owns the writer):
 * a raw string containing a status code (e.g. the SMS body), or JSON with one of
 * `code`, `sms`, `smsBody`, `body`, `text` holding it. The code is re-decoded; nothing else is trusted.
 */
export function readLastStatus(): Extract<DecodeResult, { ok: true }> | null {
  const raw = readLocal(BOARD_KEYS.lastStatus);
  if (!raw) return null;
  const candidates: string[] = [];
  const data = parseJson(raw);
  if (typeof data === "string") candidates.push(data);
  else if (isRecord(data)) {
    for (const k of ["code", "sms", "smsBody", "body", "text"]) {
      const v = data[k];
      if (typeof v === "string") candidates.push(v);
    }
  }
  candidates.push(raw);
  for (const c of candidates) {
    const r = decodeStatus(c);
    if (r.ok) return r;
  }
  return null;
}
