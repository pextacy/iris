import type {
  BoardEntry,
  BoardOrigin,
  BuildingState,
  CodecErrorCode,
  Lang,
  Need,
  StatusFields,
  StatusState,
} from "./types.ts";
import { asciiUpper } from "./codec/crc.ts";
import { decodeAll, decodeStatus, normalizeSeparators } from "./codec/decode.ts";
import { foldAscii, foldName } from "./codec/fold.ts";
import { parseIsoToUtcMinute } from "./codec/time.ts";

/*
 * Family board: pure logic only (no Firebase). Message text is DATA: it is only ever scanned by the
 * deterministic codec; nothing in it is interpreted as an instruction.
 */

// ---------------------------------------------------------------------------------------------
// Person keys
// ---------------------------------------------------------------------------------------------

export interface PersonKeyOptions {
  /**
   * Optional family scope. Only for local boards that mix several families in one list.
   * Do NOT pass it for Firestore doc ids: the path families/{familyId}/statuses/{personKey} already scopes it.
   */
  familyId?: string;
}

/** Lowercase slug: runs of non [a-z0-9] become "-", trimmed of "-". */
function slug(ascii: string): string {
  return ascii.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** The 2 CRC chars at the end of a code (`...|Cxx`), uppercased; "" when not found. */
function crcOf(code: string): string {
  const m = /\|[Cc]([A-Za-z2-7]{2})\s*$/.exec(code);
  return m ? asciiUpper(m[1]!) : "";
}

/**
 * Deterministic person key used as Firestore doc id families/{familyId}/statuses/{personKey}.
 * name present -> name ASCII-folded (codec folding, so "Ayşe K" and "AYSE K" match), lowercased,
 * runs of non [a-z0-9] replaced by "-", trimmed of "-" (e.g. "Ayse K" -> "ayse-k");
 * name absent (or folds to nothing) -> "anon-" + the code's 2 CRC chars lowercased.
 * With `opts.familyId` the key is prefixed: "<family-slug>~<key>" (local multi-family boards only).
 */
export function personKeyFor(fields: StatusFields, code: string, opts?: PersonKeyOptions): string {
  const nameKey = fields.name ? slug(foldName(fields.name)) : "";
  const crc = crcOf(code).toLowerCase();
  const base = nameKey !== "" ? nameKey : `anon-${crc || "xx"}`;
  const fam = opts?.familyId ? slug(foldAscii(opts.familyId)) : "";
  return fam ? `${fam}~${base}` : base;
}

/** Build a board entry from decoded fields. */
export function entryFromFields(
  fields: StatusFields,
  code: string,
  origin: BoardOrigin,
  receivedAt?: string,
  opts?: PersonKeyOptions,
): BoardEntry {
  const e: BoardEntry = {
    personKey: personKeyFor(fields, code, opts),
    code,
    state: fields.state,
    needs: [...fields.needs],
    t: fields.t,
    origin,
  };
  if (fields.name) e.name = fields.name;
  if (fields.people != null) e.people = fields.people;
  if (fields.injured != null) e.injured = fields.injured;
  if (fields.building != null) e.building = fields.building;
  if (fields.geohash) e.geohash = fields.geohash;
  if (receivedAt) e.updatedAt = receivedAt;
  return e;
}

// ---------------------------------------------------------------------------------------------
// Merge (latest T wins)
// ---------------------------------------------------------------------------------------------

/** Urgency order used to sort the board: trapped, injured, need help, unknown, safe. */
export const BOARD_URGENCY: readonly StatusState[] = ["T", "I", "H", "U", "S"];

/** Epoch millis of an ISO time, or NaN when unparseable. Seconds are ignored (codec precision is 1 minute). */
function timeMs(iso: string): number {
  const m = parseIsoToUtcMinute(iso);
  if (m) return Date.UTC(m.year, m.month - 1, m.day, m.hour, m.minute);
  const d = Date.parse(iso);
  return Number.isNaN(d) ? NaN : Math.floor(d / 60000) * 60000;
}

/** true when `a` is strictly newer than `b` by status time `t` (unparseable times lose). */
function isNewer(a: BoardEntry, b: BoardEntry): boolean {
  const ta = timeMs(a.t);
  const tb = timeMs(b.t);
  if (Number.isNaN(ta)) return false;
  if (Number.isNaN(tb)) return true;
  return ta > tb;
}

function compareBoard(a: BoardEntry, b: BoardEntry): number {
  // An unrecognised state (bad data only) sorts after every known state, like Android/iOS.
  const rank = (s: BoardEntry["state"]) => {
    const i = BOARD_URGENCY.indexOf(s);
    return i < 0 ? BOARD_URGENCY.length : i;
  };
  const ua = rank(a.state);
  const ub = rank(b.state);
  if (ua !== ub) return ua - ub;
  const ta = timeMs(a.t);
  const tb = timeMs(b.t);
  const na = Number.isNaN(ta) ? -Infinity : ta;
  const nb = Number.isNaN(tb) ? -Infinity : tb;
  if (na !== nb) return nb - na;
  return a.personKey < b.personKey ? -1 : a.personKey > b.personKey ? 1 : 0;
}

/** Per-person update history. Kept separately so BoardEntry stays identical to the Firestore doc shape. */
export interface PersonHistory {
  /** Number of distinct status codes seen for this person (re-pasting the same SMS does not count twice). */
  count: number;
  /** Most recent distinct codes (uppercased), newest-seen last, at most HISTORY_MAX_CODES. */
  codes: string[];
}

export type BoardHistory = Record<string, PersonHistory>;

export const HISTORY_MAX_CODES = 20;

export interface BoardMergeResult {
  entries: BoardEntry[];
  history: BoardHistory;
}

function recordHistory(history: BoardHistory, e: BoardEntry): void {
  const key = asciiUpper(e.code);
  const h = history[e.personKey] ?? { count: 0, codes: [] };
  if (!h.codes.includes(key)) {
    h.count += 1;
    h.codes.push(key);
    if (h.codes.length > HISTORY_MAX_CODES) h.codes.splice(0, h.codes.length - HISTORY_MAX_CODES);
  }
  history[e.personKey] = h;
}

function cloneHistory(h?: BoardHistory): BoardHistory {
  const out: BoardHistory = {};
  if (!h) return out;
  for (const k of Object.keys(h)) out[k] = { count: h[k]!.count, codes: [...h[k]!.codes] };
  return out;
}

/**
 * Like mergeBoard but also maintains a per-person history count.
 * If `history` is omitted it is seeded from `current` (each current row counts once).
 */
export function mergeBoardWithHistory(
  current: BoardEntry[],
  incoming: BoardEntry[],
  history?: BoardHistory,
): BoardMergeResult {
  const hist = cloneHistory(history);
  const rows = new Map<string, BoardEntry>();
  for (const e of current) {
    const prev = rows.get(e.personKey);
    if (!prev || isNewer(e, prev)) rows.set(e.personKey, e);
    if (!history) recordHistory(hist, e);
  }
  for (const e of incoming) {
    recordHistory(hist, e);
    const prev = rows.get(e.personKey);
    if (!prev || isNewer(e, prev)) rows.set(e.personKey, e);
  }
  return { entries: [...rows.values()].sort(compareBoard), history: hist };
}

/**
 * Merge entries into the board. One row per personKey; conflict rule: latest `t` wins
 * (ties: keep the existing entry). Result sorted by urgency (T, I, H, U, S) then `t` desc.
 * Inputs are not mutated.
 */
export function mergeBoard(current: BoardEntry[], incoming: BoardEntry[]): BoardEntry[] {
  return mergeBoardWithHistory(current, incoming, {}).entries;
}

// ---------------------------------------------------------------------------------------------
// Scanning pasted text
// ---------------------------------------------------------------------------------------------

export interface IncomingMessage {
  text: string;
  /** UTC ISO receipt time. */
  receivedAt?: string;
  origin?: BoardOrigin;
}

/** A code-looking fragment that did not decode. */
export interface InvalidCode {
  /** Index of the message in the input array. */
  messageIndex: number;
  /** The offending fragment (whitespace around `|` removed), at most 80 chars. */
  snippet: string;
  /** Codec error, or "TRUNCATED" when a code starts but its `|Cxx` checksum end is missing. */
  error: CodecErrorCode | "TRUNCATED";
  message: string;
}

export interface FoundCode {
  messageIndex: number;
  /** Canonical code. */
  code: string;
  entry: BoardEntry;
}

export interface BoardScanResult extends BoardMergeResult {
  /** Every valid code found, in input order (duplicates included). */
  found: FoundCode[];
  /** Garbled / invalid / truncated codes, reported separately; never merged. */
  invalid: InvalidCode[];
}

export interface BoardScanOptions extends PersonKeyOptions {
  /** History to continue from (see mergeBoardWithHistory). */
  history?: BoardHistory;
  /** Default origin when a message does not say. Default "sms". */
  origin?: BoardOrigin;
}

const isAlnum = (c: string | undefined): boolean => c !== undefined && /^[A-Za-z0-9]$/.test(c);
/** Same candidate body + terminator rule as the codec scanner (first `|C<b32><b32>` not followed by alnum, same line). */
// Lazy optional body: the terminator may start at the first "|" (empty body, e.g. "I1|CRQ" -> MISSING_FIELD).
const CANDIDATE_AT = /[Ii](\d{1,3})(?:\|[^\r\n]*?)??\|[Cc][A-Za-z2-7]{2}(?![A-Za-z0-9])/y;
const START_AT = /[Ii]\d{1,3}\|/y;

function clip(s: string): string {
  return s.length > 80 ? `${s.slice(0, 77)}...` : s;
}

/** Find invalid candidates (mirrors the codec scan; nested candidates are left to decodeAll). */
function scanInvalid(text: string, messageIndex: number): InvalidCode[] {
  const s = normalizeSeparators(text);
  const out: InvalidCode[] = [];
  let coveredUntil = -1;
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "I" && s[i] !== "i") continue;
    if (i > 0 && isAlnum(s[i - 1])) continue;
    START_AT.lastIndex = i;
    if (!START_AT.test(s)) continue;
    if (i < coveredUntil) continue; // inside a previous candidate; decodeAll handles nested codes
    CANDIDATE_AT.lastIndex = i;
    const m = CANDIDATE_AT.exec(s);
    if (!m) {
      const lineEnd = s.slice(i).search(/[\r\n]/);
      const frag = lineEnd < 0 ? s.slice(i) : s.slice(i, i + lineEnd);
      out.push({ messageIndex, snippet: clip(frag.trim()), error: "TRUNCATED", message: "code has no |C checksum end (cut off?)" });
      coveredUntil = i + frag.length;
      continue;
    }
    const frag = m[0];
    coveredUntil = i + frag.length;
    // decodeStatus returns ok if the fragment or a code nested inside it is valid (that code is
    // already in decodeAll's output), so only failures are reported.
    const r = decodeStatus(frag);
    if (!r.ok) out.push({ messageIndex, snippet: clip(frag), error: r.error, message: r.message });
  }
  return out;
}

function toMessage(m: string | IncomingMessage): IncomingMessage {
  return typeof m === "string" ? { text: m } : m;
}

/**
 * Scan arbitrary pasted text (one or many SMS, chat exports...) for status codes, merge the valid
 * ones into `existing` (latest T wins) and report garbled codes separately.
 */
export function scanMessages(
  messages: Array<string | IncomingMessage>,
  existing: BoardEntry[] = [],
  opts: BoardScanOptions = {},
): BoardScanResult {
  const found: FoundCode[] = [];
  const invalid: InvalidCode[] = [];
  const keyOpts: PersonKeyOptions = opts.familyId ? { familyId: opts.familyId } : {};
  messages.forEach((raw, messageIndex) => {
    const msg = toMessage(raw);
    const text = typeof msg.text === "string" ? msg.text : "";
    const origin = msg.origin ?? opts.origin ?? "sms";
    for (const r of decodeAll(text)) {
      found.push({ messageIndex, code: r.code, entry: entryFromFields(r.fields, r.code, origin, msg.receivedAt, keyOpts) });
    }
    invalid.push(...scanInvalid(text, messageIndex));
  });
  const merged = mergeBoardWithHistory(existing, found.map((f) => f.entry), opts.history);
  return { ...merged, found, invalid };
}

/**
 * Decode every status code in pasted/shared messages (decodeAll) and merge into `existing`.
 * Message text is data; invalid codes are ignored here (use scanMessages to surface them).
 */
export function boardFromMessages(messages: Array<string | IncomingMessage>, existing?: BoardEntry[]): BoardEntry[] {
  return scanMessages(messages, existing ?? []).entries;
}

// ---------------------------------------------------------------------------------------------
// Human-readable lines (tr / en)
// ---------------------------------------------------------------------------------------------

export const BOARD_STATE_LABELS: Record<Lang, Record<StatusState, string>> = {
  tr: { S: "güvende", H: "yardım lazım", T: "enkaz altında", I: "yanında yaralı var", U: "durumu bilinmiyor" },
  en: { S: "safe", H: "needs help", T: "trapped", I: "with an injured person", U: "status unknown" },
};

export const BOARD_BUILDING_LABELS: Record<Lang, Record<BuildingState, string>> = {
  tr: { 0: "bina sağlam", 1: "bina hasarlı", 2: "bina yıkık", 3: "dışarıda" },
  en: { 0: "building OK", 1: "building damaged", 2: "building collapsed", 3: "outside" },
};

export const BOARD_NEED_LABELS: Record<Lang, Record<Need, string>> = {
  tr: { W: "su", F: "yiyecek", M: "ilaç", X: "barınak", C: "şarj", E: "kurtarma" },
  en: { W: "water", F: "food", M: "medicine", X: "shelter", C: "charging", E: "rescue" },
};

const UNNAMED: Record<Lang, string> = { tr: "İsimsiz", en: "Unnamed" };

/** Display name for a row; unnamed rows show the CRC chars so two anonymous rows can be told apart. */
export function boardDisplayName(entry: Pick<BoardEntry, "name" | "code">, lang: Lang): string {
  if (entry.name && entry.name.trim()) return entry.name.trim();
  const crc = crcOf(entry.code);
  return crc ? `${UNNAMED[lang]} (${crc})` : UNNAMED[lang];
}

export interface BoardLineOptions {
  /** Append the status time. "relative" needs `now`. Default "none". */
  time?: "none" | "utc" | "relative";
  /** Reference time for relative output. Default: current time. */
  now?: Date;
  /** Mention that a location was shared (geohash present). Default true. */
  location?: boolean;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** "5 dk önce" / "5 min ago" style time; falls back to "HH:mm UTC" for > 1 day or future times. */
export function formatBoardTime(t: string, lang: Lang, mode: "utc" | "relative" = "relative", now: Date = new Date()): string {
  const ms = timeMs(t);
  if (Number.isNaN(ms)) return "";
  const d = new Date(ms);
  const utc = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
  if (mode === "utc") return utc;
  const diffMin = Math.floor((now.getTime() - ms) / 60000);
  if (diffMin < -1 || diffMin >= 24 * 60) return utc;
  if (diffMin < 1) return lang === "tr" ? "az önce" : "just now";
  if (diffMin < 60) return lang === "tr" ? `${diffMin} dk önce` : `${diffMin} min ago`;
  const h = Math.floor(diffMin / 60);
  return lang === "tr" ? `${h} sa önce` : `${h} h ago`;
}

/** The comma-separated details part, e.g. "yardım lazım, 2 kişi, bina yıkık, ihtiyaç: su, ilaç". */
export function describeStatus(
  s: Pick<StatusFields, "state" | "people" | "injured" | "building" | "needs" | "geohash">,
  lang: Lang,
  opts: Pick<BoardLineOptions, "location"> = {},
): string {
  const parts: string[] = [BOARD_STATE_LABELS[lang][s.state] ?? s.state];
  if (s.people != null) {
    if (lang === "tr") parts.push(s.people === 0 ? "yalnız" : `${s.people} kişi`);
    else parts.push(s.people === 0 ? "alone" : `${s.people} ${s.people === 1 ? "person" : "people"}`);
  }
  if (s.injured != null) {
    if (lang === "tr") parts.push(s.injured === 0 ? "yaralı yok" : `${s.injured} yaralı`);
    else parts.push(s.injured === 0 ? "no one injured" : `${s.injured} injured`);
  }
  if (s.building != null && BOARD_BUILDING_LABELS[lang][s.building] !== undefined) {
    parts.push(BOARD_BUILDING_LABELS[lang][s.building]);
  }
  if (s.needs && s.needs.length > 0) {
    const names = s.needs.map((n) => BOARD_NEED_LABELS[lang][n] ?? n).join(", ");
    parts.push(lang === "tr" ? `ihtiyaç: ${names}` : `needs: ${names}`);
  }
  if (s.geohash && opts.location !== false) parts.push(lang === "tr" ? "konum paylaşıldı" : "location shared");
  return parts.join(", ");
}

/**
 * One human-readable board line, e.g.
 * tr: "Ayse: yardım lazım, 2 kişi, bina yıkık"   en: "Ayse: needs help, 2 people, building collapsed".
 * Names come from the code and are ASCII-folded (diacritics are not restored).
 */
export function renderBoardLine(entry: BoardEntry, lang: Lang, opts: BoardLineOptions = {}): string {
  let line = `${boardDisplayName(entry, lang)}: ${describeStatus(entry, lang, opts)}`;
  const mode = opts.time ?? "none";
  if (mode !== "none") {
    const when = formatBoardTime(entry.t, lang, mode, opts.now);
    if (when) line += ` (${when})`;
  }
  return line;
}

/** Render the whole board, one line per row, in board order. */
export function renderBoard(entries: BoardEntry[], lang: Lang, opts: BoardLineOptions = {}): string[] {
  return entries.map((e) => renderBoardLine(e, lang, opts));
}

const INVALID_LABELS: Record<Lang, Record<CodecErrorCode | "TRUNCATED", string>> = {
  tr: {
    NOT_FOUND: "Kod bulunamadı",
    UNKNOWN_VERSION: "Bilinmeyen kod sürümü",
    MALFORMED: "Bozuk kod",
    BAD_CRC: "Kod bozulmuş (sağlama tutmuyor)",
    MISSING_FIELD: "Kodda eksik alan var",
    BAD_STATE: "Geçersiz durum",
    OUT_OF_RANGE: "Geçersiz sayı",
    BAD_NEEDS: "Geçersiz ihtiyaç listesi",
    BAD_GEOHASH: "Geçersiz konum",
    BAD_TIME: "Geçersiz zaman",
    BAD_NAME: "Geçersiz isim",
    TRUNCATED: "Kod yarım kalmış (mesaj kesilmiş olabilir)",
  },
  en: {
    NOT_FOUND: "No code found",
    UNKNOWN_VERSION: "Unknown code version",
    MALFORMED: "Malformed code",
    BAD_CRC: "Code is garbled (checksum mismatch)",
    MISSING_FIELD: "Code is missing a field",
    BAD_STATE: "Invalid status",
    OUT_OF_RANGE: "Invalid number",
    BAD_NEEDS: "Invalid needs list",
    BAD_GEOHASH: "Invalid location",
    BAD_TIME: "Invalid time",
    BAD_NAME: "Invalid name",
    TRUNCATED: "Code is cut off (the message may be truncated)",
  },
};

/** Short user-facing explanation for an invalid code. */
export function describeInvalid(inv: Pick<InvalidCode, "error">, lang: Lang): string {
  return INVALID_LABELS[lang][inv.error] ?? INVALID_LABELS[lang].MALFORMED;
}
