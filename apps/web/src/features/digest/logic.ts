/**
 * Pure helpers for the announcement digest and translation features (no React, no Firebase).
 *
 * Model output is never trusted: digest lines are cut to the schema limits, links are kept only when they
 * appear verbatim in the announcement, and numbers in a line that do not occur in the announcement mark that
 * line as unverified. Translations must keep every Iris status code exactly.
 */
import { decodeAll, entryFromFields, parseModelJson, renderBoardLine, type Lang } from "@iris/core";

/** Announcement text sent to the model is cut at this many characters. */
export const MAX_ANNOUNCEMENT_CHARS = 12_000;
/** Translation input is cut at this many characters (output schema allows 2000). */
export const MAX_TRANSLATE_CHARS = 2_000;
export const MAX_DIGEST_LINES = 3;
export const MAX_LINE_CHARS = 160;
export const MAX_MODEL_LINKS = 3;
export const MAX_LOCAL_LINKS = 10;
export const MAX_SOURCE_CHARS = 80;

// ---------------------------------------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------------------------------------

export interface ExtractedLink {
  /** Exactly as written in the announcement. */
  text: string;
  /** Safe http(s) URL for the anchor. */
  href: string;
  host: string;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const TRAILING_CHAR = /[.,;:!?'"»”’)\]}]/;

function trimUrl(raw: string): string {
  let s = raw;
  // Strip trailing punctuation one char at a time, but keep a closing paren that balances one in the URL.
  while (s.length > 0 && TRAILING_CHAR.test(s.slice(-1))) {
    if (s.endsWith(")")) {
      const opens = (s.match(/\(/g) ?? []).length;
      const closes = (s.match(/\)/g) ?? []).length;
      if (opens >= closes) break;
    }
    s = s.slice(0, -1);
  }
  return s;
}

/** Turn a URL as written into a safe http(s) href, or null. */
export function toSafeHref(text: string): ExtractedLink | null {
  const candidate = /^www\./i.test(text) ? `https://${text}` : text;
  try {
    const u = new URL(candidate);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname || !u.hostname.includes(".")) return null;
    if (u.username || u.password) return null; // "https://afad.gov.tr@evil.example" style tricks
    return { text, href: u.href, host: u.hostname.toLowerCase() };
  } catch {
    return null;
  }
}

/** All distinct http(s)/www links in the text, in order of appearance (deterministic, works offline). */
export function extractLinks(text: string, max = MAX_LOCAL_LINKS): ExtractedLink[] {
  const out: ExtractedLink[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(URL_RE)) {
    const raw = trimUrl(m[0]);
    const link = toSafeHref(raw);
    if (!link || seen.has(link.href)) continue;
    seen.add(link.href);
    out.push(link);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------------------

/** Digit runs (>= 2 digits) with spaces, dots, dashes, slashes and parentheses between digits removed. */
function digitRuns(s: string): string[] {
  const joined = s.replace(/(\d)[\s.\-/()]+(?=\d)/g, "$1");
  return joined.match(/\d{2,}/g) ?? [];
}

/** Numbers in `line` that do not occur in the announcement (phone numbers, times, counts). */
export function unknownNumbers(line: string, announcement: string): string[] {
  const haystack = digitRuns(announcement).join("|");
  return digitRuns(line).filter((run) => !haystack.includes(run));
}

// ---------------------------------------------------------------------------------------------------------
// Digest output
// ---------------------------------------------------------------------------------------------------------

export interface DigestLine {
  text: string;
  /** Numbers in this line that are not in the announcement. Non-empty means "check the original". */
  unknownNumbers: string[];
}

export interface DigestParsed {
  lines: DigestLine[];
  /** Model links that appear verbatim in the announcement. */
  links: ExtractedLink[];
  /** Model links dropped because they are not in the announcement. */
  droppedLinks: number;
}

function cutLine(s: string): string {
  const clean = s.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= MAX_LINE_CHARS) return clean;
  const slice = clean.slice(0, MAX_LINE_CHARS - 1);
  const sp = slice.lastIndexOf(" ");
  return `${(sp > MAX_LINE_CHARS * 0.6 ? slice.slice(0, sp) : slice).trimEnd()}…`;
}

/** Validate digest model output against spec/prompts/digest.json output_schema. Null if unusable. */
export function parseDigestOutput(text: string, announcement: string): DigestParsed | null {
  const parsed = parseModelJson(text);
  if (!parsed.ok) return null;
  const obj = parsed.value as { lines?: unknown; links?: unknown } | null;
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || !Array.isArray(obj.lines)) return null;

  const lines: DigestLine[] = [];
  for (const l of obj.lines) {
    if (typeof l !== "string") continue;
    const t = cutLine(l.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, ""));
    if (!t) continue;
    lines.push({ text: t, unknownNumbers: unknownNumbers(t, announcement) });
    if (lines.length >= MAX_DIGEST_LINES) break;
  }
  if (lines.length === 0) return null;

  const links: ExtractedLink[] = [];
  let droppedLinks = 0;
  const seen = new Set<string>();
  if (Array.isArray(obj.links)) {
    for (const l of obj.links) {
      if (typeof l !== "string") continue;
      const raw = l.trim();
      if (!raw) continue;
      const link = raw.length >= 4 && announcement.includes(raw) ? toSafeHref(raw) : null;
      if (!link) {
        droppedLinks++;
        continue;
      }
      if (seen.has(link.href)) continue;
      seen.add(link.href);
      links.push(link);
      if (links.length >= MAX_MODEL_LINKS) break;
    }
  }
  return { lines, links, droppedLinks };
}

/** Model links first, then the remaining links found locally, without duplicates. */
export function mergeLinks(model: ExtractedLink[], local: ExtractedLink[]): ExtractedLink[] {
  const seen = new Set(model.map((l) => l.href));
  return [...model, ...local.filter((l) => !seen.has(l.href))];
}

// ---------------------------------------------------------------------------------------------------------
// Translation
// ---------------------------------------------------------------------------------------------------------

export interface TargetLanguage {
  code: string;
  /** English name passed to the prompt. */
  prompt: string;
  /** Endonym shown in the picker. */
  label: string;
  rtl?: boolean;
}

/** Languages family members commonly use in Türkiye. Names are sent to the model in English. */
export const TARGET_LANGUAGES: readonly TargetLanguage[] = [
  { code: "tr", prompt: "Turkish", label: "Türkçe" },
  { code: "en", prompt: "English", label: "English" },
  { code: "ar", prompt: "Arabic", label: "العربية", rtl: true },
  { code: "kmr", prompt: "Kurdish (Kurmanji, Latin script)", label: "Kurdî (Kurmancî)" },
  { code: "fa", prompt: "Persian", label: "فارسی", rtl: true },
  { code: "ru", prompt: "Russian", label: "Русский" },
  { code: "uk", prompt: "Ukrainian", label: "Українська" },
  { code: "az", prompt: "Azerbaijani", label: "Azərbaycanca" },
  { code: "de", prompt: "German", label: "Deutsch" },
  { code: "fr", prompt: "French", label: "Français" },
  { code: "es", prompt: "Spanish", label: "Español" },
  { code: "it", prompt: "Italian", label: "Italiano" },
  { code: "pt", prompt: "Portuguese", label: "Português" },
  { code: "nl", prompt: "Dutch", label: "Nederlands" },
  { code: "pl", prompt: "Polish", label: "Polski" },
  { code: "el", prompt: "Greek", label: "Ελληνικά" },
  { code: "ro", prompt: "Romanian", label: "Română" },
  { code: "zh", prompt: "Chinese (Simplified)", label: "中文" },
  { code: "ja", prompt: "Japanese", label: "日本語" },
  { code: "ko", prompt: "Korean", label: "한국어" },
  { code: "hi", prompt: "Hindi", label: "हिन्दी" },
  { code: "ur", prompt: "Urdu", label: "اردو", rtl: true },
  { code: "id", prompt: "Indonesian", label: "Bahasa Indonesia" },
  { code: "he", prompt: "Hebrew", label: "עברית", rtl: true },
  { code: "bg", prompt: "Bulgarian", label: "Български" },
  { code: "sq", prompt: "Albanian", label: "Shqip" },
  { code: "bs", prompt: "Bosnian", label: "Bosanski" },
  { code: "ka", prompt: "Georgian", label: "ქართული" },
  { code: "hy", prompt: "Armenian", label: "Հայերեն" },
  { code: "uz", prompt: "Uzbek", label: "Oʻzbekcha" },
  { code: "kk", prompt: "Kazakh", label: "Қазақша" },
  { code: "ps", prompt: "Pashto", label: "پښتو", rtl: true },
  { code: "bn", prompt: "Bengali", label: "বাংলা" },
  { code: "vi", prompt: "Vietnamese", label: "Tiếng Việt" },
  { code: "th", prompt: "Thai", label: "ไทย" },
  { code: "sw", prompt: "Swahili", label: "Kiswahili" },
];

/** Picker value for "any other language": the user types the language name, which goes to the prompt. */
export const OTHER_LANGUAGE = "other";

export function customTarget(name: string): TargetLanguage {
  const clean = name.replace(/[^\p{L}\p{M} ()-]/gu, "").trim().slice(0, 40);
  return { code: "und", prompt: clean || "English", label: clean || "English" };
}

export const PROMPT_LANG_NAME: Record<Lang, string> = { tr: "Turkish", en: "English" };

export function findTarget(code: string): TargetLanguage {
  return TARGET_LANGUAGES.find((l) => l.code === code) ?? TARGET_LANGUAGES[1]!;
}

/** Canonical codes (uppercased) of every valid Iris status code in the text. */
export function statusCodesIn(text: string): string[] {
  return decodeAll(text).map((r) => r.code.toUpperCase());
}

export interface TranslationParsed {
  text: string;
  /** Codes in the original that are missing or changed in the translation. */
  missingCodes: string[];
}

/** Validate translate model output against spec/prompts/translate.json output_schema. Null if unusable. */
export function parseTranslateOutput(text: string, original: string): TranslationParsed | null {
  const parsed = parseModelJson(text);
  if (!parsed.ok) return null;
  const obj = parsed.value as { text?: unknown } | null;
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || typeof obj.text !== "string") return null;
  const out = obj.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g, "").trim();
  if (!out) return null;
  const clipped = out.length > MAX_TRANSLATE_CHARS ? `${out.slice(0, MAX_TRANSLATE_CHARS - 1)}…` : out;
  const kept = new Set(statusCodesIn(clipped));
  const missingCodes = decodeAll(original)
    .map((r) => r.code)
    .filter((c) => !kept.has(c.toUpperCase()));
  return { text: clipped, missingCodes };
}

/**
 * Deterministic, offline rendering of the Iris status codes in a text as readable tr/en lines.
 * Used as the no-AI answer when the target is Turkish or English.
 */
export function readableStatusLines(text: string, lang: Lang): string[] {
  return decodeAll(text).map((r) => renderBoardLine(entryFromFields(r.fields, r.code, "manual"), lang));
}
