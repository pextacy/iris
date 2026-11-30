import { FOLD_TABLE } from "../codec/fold.ts";

/**
 * Search normalisation (Turkish-aware), per Unicode code point:
 * 1. FOLD_TABLE hit -> its ASCII replacement (ç->c, ğ->g, ı/İ/I->i, ö->o, ş->s, ü->u, ...).
 * 2. ASCII letters/digits -> lowercased.
 * 3. Other non-ASCII letters -> NFD with combining marks stripped, if that leaves ASCII letters
 *    (é->e, â->a); otherwise a separator.
 * 4. Everything else (punctuation, whitespace, emoji, apostrophes) -> a single space.
 * Output contains only [a-z0-9 ]. Lowercasing happens after folding so "I" and "İ" both become "i"
 * regardless of locale (avoids the JS/Unicode dotted-I pitfalls).
 */
export function normalizeForSearch(text: string): string {
  let out = "";
  for (const ch of text) {
    let s = FOLD_TABLE[ch] ?? ch;
    if (s.length === 1 && s.charCodeAt(0) > 0x7f) {
      s = s.normalize("NFD").replace(/[̀-ͯ]/g, "");
    }
    for (const c of s.toLowerCase()) {
      const code = c.charCodeAt(0);
      out += (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39) ? c : " ";
    }
  }
  return out;
}

/** Split normalised text into raw tokens (no stop-word removal, no stemming). */
export function rawTokens(text: string): string[] {
  return normalizeForSearch(text).split(" ").filter((t) => t.length > 0);
}
