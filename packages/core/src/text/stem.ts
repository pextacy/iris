import type { Lang } from "../types.ts";

/**
 * Very light, deterministic stemmers (portable to Kotlin/Swift in a few lines).
 *
 * tr: fixed-prefix truncation to 5 characters ("F5"). Turkish is agglutinative ("deprem", "depremde",
 *     "depremden" -> "depre"); prefix truncation is a well-known strong baseline for Turkish IR.
 * en: strip a few inflectional suffixes (ies->y, sses->ss, ing, ed, es, s), keeping a stem of >= 4 chars
 *     ("during" stays "during", "bleeding" -> "bleed", "trapped" -> "trap").
 * Tokens that contain digits are never stemmed.
 */
export const TR_PREFIX_LEN = 5;

export function stem(token: string, lang?: Lang): string {
  if (!lang || /[0-9]/.test(token)) return token;
  if (lang === "tr") return token.length > TR_PREFIX_LEN ? token.slice(0, TR_PREFIX_LEN) : token;
  return stemEn(token);
}

function stemEn(t: string): string {
  if (t.length <= 3) return t;
  if (t.endsWith("ies") && t.length > 4) return t.slice(0, -3) + "y";
  if (t.endsWith("sses")) return t.slice(0, -2);
  if (t.endsWith("ss") || t.endsWith("us") || t.endsWith("is")) return t;
  if (t.endsWith("ing") && t.length >= 7) return undouble(t.slice(0, -3));
  if (t.endsWith("ed") && t.length >= 6) return undouble(t.slice(0, -2));
  if (t.endsWith("es") && t.length >= 5 && /(?:sh|ch|x|z)es$/.test(t)) return t.slice(0, -2);
  if (t.endsWith("s") && t.length >= 4) return t.slice(0, -1);
  return t;
}

/** "stopp" -> "stop", "dropp" -> "drop" (but keep "fall", "kill", "press"). */
function undouble(s: string): string {
  const n = s.length;
  if (n >= 3 && s[n - 1] === s[n - 2] && !"lsz".includes(s[n - 1]!)) return s.slice(0, -1);
  return s;
}
