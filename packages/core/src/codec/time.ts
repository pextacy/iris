/** Time helpers for the `T` field (yyMMddHHmm, UTC, years 2000-2099). */

const pad2 = (n: number): string => String(n).padStart(2, "0");

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
}

export interface UtcMinute {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function validMinute(m: UtcMinute): boolean {
  return (
    m.year >= 2000 && m.year <= 2099 &&
    m.month >= 1 && m.month <= 12 &&
    m.day >= 1 && m.day <= daysInMonth(m.year, m.month) &&
    m.hour >= 0 && m.hour <= 23 &&
    m.minute >= 0 && m.minute <= 59
  );
}

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse an ISO 8601 timestamp `YYYY-MM-DDTHH:mm[:ss[.fff]](Z|±HH:MM)` into a UTC minute
 * (seconds truncated). Returns null when malformed or outside 2000-2099 after conversion to UTC.
 */
export function parseIsoToUtcMinute(iso: string): UtcMinute | null {
  const m = ISO_RE.exec(iso);
  if (!m) return null;
  const local: UtcMinute = { year: +m[1]!, month: +m[2]!, day: +m[3]!, hour: +m[4]!, minute: +m[5]! };
  const sec = m[6] === undefined ? 0 : +m[6];
  if (sec > 59) return null;
  // Validate local calendar fields with a wide year range first.
  if (local.month < 1 || local.month > 12 || local.day < 1 || local.day > daysInMonth(local.year, local.month)) return null;
  if (local.hour > 23 || local.minute > 59) return null;
  let offsetMin = 0;
  const tz = m[7]!;
  if (tz !== "Z") {
    const oh = +tz.slice(1, 3);
    const om = +tz.slice(4, 6);
    if (oh > 23 || om > 59) return null;
    offsetMin = (tz[0] === "-" ? -1 : 1) * (oh * 60 + om);
  }
  const ms = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - offsetMin * 60000;
  const d = new Date(ms);
  const utc: UtcMinute = {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
  return validMinute(utc) ? utc : null;
}

/** UTC minute -> `yyMMddHHmm`. */
export function formatT(m: UtcMinute): string {
  return pad2(m.year % 100) + pad2(m.month) + pad2(m.day) + pad2(m.hour) + pad2(m.minute);
}

/** `yyMMddHHmm` -> UTC minute, or null when not 10 digits or not a valid calendar minute. */
export function parseT(t: string): UtcMinute | null {
  if (!/^\d{10}$/.test(t)) return null;
  const m: UtcMinute = {
    year: 2000 + +t.slice(0, 2),
    month: +t.slice(2, 4),
    day: +t.slice(4, 6),
    hour: +t.slice(6, 8),
    minute: +t.slice(8, 10),
  };
  return validMinute(m) ? m : null;
}

/** UTC minute -> `YYYY-MM-DDTHH:mm:00Z`. */
export function toIso(m: UtcMinute): string {
  return `${m.year}-${pad2(m.month)}-${pad2(m.day)}T${pad2(m.hour)}:${pad2(m.minute)}:00Z`;
}

/** Date -> `YYYY-MM-DDTHH:mm:00Z` (UTC, seconds truncated). Convenience for composers. */
export function isoMinuteFromDate(d: Date): string {
  return toIso({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  });
}
