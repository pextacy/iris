/**
 * SMS helpers for the composer: GSM-7 septet counting, the readable line, body assembly that really fits
 * one SMS, and the hand-off to the system composer / clipboard / share sheet. Iris never sends by itself.
 */
import { buildSmsBody, describeStatus, foldAscii, SMS_BUDGET, type Lang, type StatusFields } from "@iris/core";

/** GSM 03.38 basic character set (1 septet each). */
const GSM7_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
/** GSM 03.38 extension table (escape + char = 2 septets each). Note: `|` is here, and every code has several. */
const GSM7_EXT = "^{}\\[~]|€\f";

export interface SmsLength {
  /** Septets used under GSM-7; null if the text needs UCS-2. */
  septets: number | null;
  /** Number of extension-table characters (each counts 2). */
  extChars: number;
  /** True if the whole body fits one GSM-7 SMS. */
  fits: boolean;
}

export function smsLength(text: string): SmsLength {
  let septets = 0;
  let ext = 0;
  for (const ch of text) {
    if (GSM7_BASIC.includes(ch)) septets += 1;
    else if (GSM7_EXT.includes(ch)) {
      septets += 2;
      ext += 1;
    } else {
      return { septets: null, extChars: ext, fits: false };
    }
  }
  return { septets, extChars: ext, fits: septets <= SMS_BUDGET };
}

/** Readable line: "<name>: <details>", e.g. "Ayse: yardim lazim, 2 kisi, bina hasarli" (folded later). */
export function humanLine(fields: StatusFields, lang: Lang): string {
  const details = describeStatus(fields, lang);
  return fields.name ? `${fields.name}: ${details}` : details;
}

/** Keep only GSM-7 basic characters that are also printable ASCII (after Turkish-aware folding). */
function gsmSafe(line: string): string {
  return foldAscii(line)
    .replace(/[^\x20-\x7e]/g, " ")
    .replace(/[\^{}\\[\]~|`]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Build `<code> <readable line>` so that the GSM-7 septet count (not just the char count) fits one SMS.
 * core's buildSmsBody budgets characters; the code's `|` separators cost 2 septets each, so we shrink the
 * budget by that amount.
 */
export function buildFittingSms(code: string, line: string): { body: string; length: SmsLength; shortened: boolean } {
  const safe = gsmSafe(line);
  const codeExt = smsLength(code).extChars;
  const budget = Math.max(code.length, SMS_BUDGET - codeExt);
  const body = buildSmsBody(code, safe, budget);
  const full = safe ? `${code} ${safe}` : code;
  return { body, length: smsLength(body), shortened: body !== full };
}

/** sms: URI with a prefilled body. `?&body=` is understood by both Android and iOS composers. */
export function smsHref(body: string): string {
  return `sms:?&body=${encodeURIComponent(body)}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function canShare(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.share === "function";
}

/** Opens the share sheet. Resolves false if unsupported or cancelled; never throws. */
export async function shareText(text: string): Promise<boolean> {
  if (!canShare()) return false;
  try {
    await navigator.share({ text });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Optional translated line (online only, F31)
// ---------------------------------------------------------------------------------------------------------

/** Separator between the line in the chosen line language and the translated line. */
export const EXTRA_SEPARATOR = " / ";
/** A translated line cut shorter than this is dropped (a stub would only confuse). */
export const MIN_EXTRA_CHARS = 16;

/**
 * ASCII-fold a translated human line for a GSM-7 SMS. Returns null when folding loses too much (non-Latin script)
 * or when the translation brings in numbers that the original line does not have (model output is data).
 */
export function foldTranslatedLine(translated: string, original: string): string | null {
  const folded = gsmSafe(translated.replace(/\n/g, " "));
  if (!folded) return null;
  const before = (translated.match(/\p{L}/gu) ?? []).length;
  const after = (folded.match(/[A-Za-z]/g) ?? []).length;
  if (before === 0 || after < before * 0.8) return null;
  const allowed = new Set(original.match(/\d+/g) ?? []);
  if ((folded.match(/\d+/g) ?? []).some((d) => !allowed.has(d))) return null;
  return folded;
}

export type ExtraFit = "none" | "full" | "shortened" | "dropped";

/**
 * `<code> <line>[ / <extra>]` that fits one SMS. The code and the line are fitted by buildFittingSms exactly as
 * without a translation and always win; the translated line only uses the room left (the same helper shortens
 * it with "..."), and is dropped when the line itself was cut or fewer than MIN_EXTRA_CHARS chars would remain.
 * The status code is never changed.
 */
export function buildFittingSmsWithExtra(
  code: string,
  line: string,
  extra: string | null | undefined,
): { body: string; length: SmsLength; shortened: boolean; extra: ExtraFit } {
  const base = buildFittingSms(code, line);
  const cleanExtra = extra ? gsmSafe(extra) : "";
  if (!cleanExtra) return { ...base, extra: "none" };
  const cleanLine = gsmSafe(line);
  if (!cleanLine || base.shortened) return { ...base, extra: "dropped" };
  const combined = buildFittingSms(code, `${cleanLine}${EXTRA_SEPARATOR}${cleanExtra}`);
  const prefix = `${code} ${cleanLine}${EXTRA_SEPARATOR}`;
  if (!combined.body.startsWith(prefix)) return { ...base, extra: "dropped" };
  if (!combined.shortened) return { ...combined, shortened: false, extra: "full" };
  const kept = combined.body.slice(prefix.length).replace(/\.\.\.$/, "");
  if (kept.length < MIN_EXTRA_CHARS) return { ...base, extra: "dropped" };
  return { ...combined, shortened: false, extra: "shortened" };
}
