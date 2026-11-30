import type { Lang } from "../types.ts";

/**
 * Small stop-word lists, already in normalised (folded, lowercase ASCII) form.
 * Kept deliberately short: words that carry meaning in an emergency ("yok", "not", "no", "help")
 * are NOT stop words. "su" is excluded on purpose: "şu" (that) and "su" (water) fold to the same token.
 */
const TR = [
  "acaba", "ama", "ancak", "bana", "beni", "ben", "benim", "bile", "bir", "biri", "birsey", "biz", "bize",
  "bizim", "bu", "buna", "bunu", "bunun", "da", "daha", "de", "diye", "en", "gibi", "hem", "hep", "her",
  "icin", "ile", "ise", "kadar", "ki", "kim", "mi", "mu", "na", "ne", "neden", "nasil", "nerede", "nereye",
  "niye", "o", "olan", "olarak", "on", "ona", "onu", "onun", "sen", "seni", "siz", "size", "sizin",
  "sey", "seyi", "ve", "veya", "ya", "yani", "zaten", "lutfen",
  "yapmaliyim", "yapmali", "yapmaliyiz", "yapayim", "yapalim", "yapilir", "yapilmali", "yapmam", "yapmamiz",
  "etmeliyim", "etmeli", "etmeliyiz", "olur", "olursa", "midir", "mudur",
  // Question copulas: "X nedir?" must not match a passage on "nedir" alone ("Bitcoin fiyatı nedir?").
  "nedir", "nelerdir",
  // Fillers that otherwise dilute relevance coverage ("Ne zaman ...?", "... var mı?", "Hangi ...?").
  "var", "zaman", "hangi",
];

const EN = [
  "a", "about", "am", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "could", "did", "do",
  "does", "doing", "for", "from", "had", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its",
  "me", "my", "of", "on", "or", "our", "please", "should", "so", "than", "that", "the", "their", "them",
  "then", "there", "these", "they", "this", "those", "to", "us", "was", "we", "were", "what", "when",
  "where", "which", "who", "why", "will", "with", "would", "you", "your",
  // Fillers that otherwise dilute relevance coverage ("trapped under debris", "what goes in a go bag").
  "under", "go", "goes", "going", "get", "got", "now", "just", "also", "very", "really", "any", "some", "here",
];

export const STOPWORDS: Record<Lang, ReadonlySet<string>> = {
  tr: new Set(TR),
  en: new Set(EN),
};

/** Union of both lists, used when the language is unknown. */
export const STOPWORDS_ANY: ReadonlySet<string> = new Set([...TR, ...EN]);

export function isStopword(token: string, lang?: Lang): boolean {
  return (lang ? STOPWORDS[lang] : STOPWORDS_ANY).has(token);
}
