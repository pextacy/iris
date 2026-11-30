import { NAME_MAX } from "./constants.ts";

/**
 * ASCII folding table. Mirrors spec/codec/schema.json#/folding/table exactly.
 * Keys are single Unicode code points; values are ASCII strings (may be empty or 2 chars).
 */
export const FOLD_TABLE: Readonly<Record<string, string>> = {
  // Turkish
  "ç": "c", "Ç": "C", "ğ": "g", "Ğ": "G", "ı": "i", "İ": "I",
  "ö": "o", "Ö": "O", "ş": "s", "Ş": "S", "ü": "u", "Ü": "U",
  "â": "a", "Â": "A", "î": "i", "Î": "I", "û": "u", "Û": "U",
  // Kurdish / Azerbaijani
  "ê": "e", "Ê": "E", "ə": "e", "Ə": "E",
  // Common Latin
  "à": "a", "á": "a", "ä": "a", "ã": "a", "å": "a", "ā": "a",
  "À": "A", "Á": "A", "Ä": "A", "Ã": "A", "Å": "A", "Ā": "A",
  "è": "e", "é": "e", "ë": "e", "ē": "e",
  "È": "E", "É": "E", "Ë": "E", "Ē": "E",
  "ì": "i", "í": "i", "ï": "i", "ī": "i",
  "Ì": "I", "Í": "I", "Ï": "I", "Ī": "I",
  "ò": "o", "ó": "o", "ô": "o", "õ": "o", "ø": "o", "ō": "o",
  "Ò": "O", "Ó": "O", "Ô": "O", "Õ": "O", "Ø": "O", "Ō": "O",
  "ù": "u", "ú": "u", "ū": "u", "Ù": "U", "Ú": "U", "Ū": "U",
  "ñ": "n", "Ñ": "N", "ý": "y", "ÿ": "y", "Ý": "Y",
  "ß": "ss", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ł": "l", "Ł": "L",
  "ś": "s", "Ś": "S", "ź": "z", "Ź": "Z", "ż": "z", "Ż": "Z", "ć": "c", "Ć": "C", "ń": "n", "Ń": "N",
  "č": "c", "Č": "C", "š": "s", "Š": "S", "ž": "z", "Ž": "Z",
  // Punctuation / spaces
  " ": " ", " ": " ", " ": " ", "\t": " ",
  "‘": "'", "’": "'", "‚": "'", "′": "'",
  "“": "\"", "”": "\"", "„": "\"",
  "–": "-", "—": "-", "−": "-",
  "…": "...", "·": ".",
};

/**
 * Fold arbitrary text to SMS-safe ASCII.
 * Per code point: table hit -> replacement; else kept if 0x20-0x7E or LF (0x0A);
 * CR (0x0D) is dropped; everything else (incl. combining marks and emoji) is dropped.
 */
export function foldAscii(text: string): string {
  let out = "";
  for (const ch of text) {
    const mapped = FOLD_TABLE[ch];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    const c = ch.codePointAt(0)!;
    if ((c >= 0x20 && c <= 0x7e) || c === 0x0a) out += ch;
  }
  return out;
}

/** Characters allowed in the `U` (name) field. */
export const NAME_ALLOWED = /^[A-Za-z0-9 .-]$/;

/**
 * Fold a display name into the `U` field value.
 * 1. foldAscii  2. newline -> space  3. drop chars outside [A-Za-z0-9 .-]
 * 4. collapse runs of spaces to one, trim  5. truncate to 12 chars  6. trim trailing spaces.
 * Returns "" when nothing remains (field is then omitted).
 */
export function foldName(raw: string): string {
  let s = foldAscii(raw).replace(/\n/g, " ");
  let kept = "";
  for (const ch of s) if (NAME_ALLOWED.test(ch)) kept += ch;
  s = kept.replace(/ {2,}/g, " ").trim();
  return s.slice(0, NAME_MAX).replace(/ +$/, "");
}

/**
 * Lowercase + fold for search/tokenizing (Turkish-aware: I, İ, ı all become i).
 */
export function foldForSearch(text: string): string {
  return foldAscii(text).toLowerCase();
}
