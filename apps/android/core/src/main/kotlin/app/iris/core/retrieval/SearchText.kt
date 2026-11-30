package app.iris.core.retrieval

import java.text.Normalizer

/**
 * Search text analysis. Port of packages/core/src/text/{normalize,stopwords,stem}.ts; results must match
 * the TypeScript implementation token for token.
 */
object SearchText {

    /**
     * ASCII folding table, keyed by Unicode code point. Mirrors spec/codec/schema.json#/folding/table and
     * packages/core/src/codec/fold.ts FOLD_TABLE exactly (112 entries).
     */
    val FOLD_TABLE: Map<Int, String> = mapOf(
        // Turkish
        0x00E7 to "c", 0x00C7 to "C", 0x011F to "g", 0x011E to "G", 0x0131 to "i", 0x0130 to "I",
        0x00F6 to "o", 0x00D6 to "O", 0x015F to "s", 0x015E to "S", 0x00FC to "u", 0x00DC to "U",
        0x00E2 to "a", 0x00C2 to "A", 0x00EE to "i", 0x00CE to "I", 0x00FB to "u", 0x00DB to "U",
        // Kurdish / Azerbaijani
        0x00EA to "e", 0x00CA to "E", 0x0259 to "e", 0x018F to "E",
        // Common Latin
        0x00E0 to "a", 0x00E1 to "a", 0x00E4 to "a", 0x00E3 to "a", 0x00E5 to "a", 0x0101 to "a",
        0x00C0 to "A", 0x00C1 to "A", 0x00C4 to "A", 0x00C3 to "A", 0x00C5 to "A", 0x0100 to "A",
        0x00E8 to "e", 0x00E9 to "e", 0x00EB to "e", 0x0113 to "e",
        0x00C8 to "E", 0x00C9 to "E", 0x00CB to "E", 0x0112 to "E",
        0x00EC to "i", 0x00ED to "i", 0x00EF to "i", 0x012B to "i",
        0x00CC to "I", 0x00CD to "I", 0x00CF to "I", 0x012A to "I",
        0x00F2 to "o", 0x00F3 to "o", 0x00F4 to "o", 0x00F5 to "o", 0x00F8 to "o", 0x014D to "o",
        0x00D2 to "O", 0x00D3 to "O", 0x00D4 to "O", 0x00D5 to "O", 0x00D8 to "O", 0x014C to "O",
        0x00F9 to "u", 0x00FA to "u", 0x016B to "u", 0x00D9 to "U", 0x00DA to "U", 0x016A to "U",
        0x00F1 to "n", 0x00D1 to "N", 0x00FD to "y", 0x00FF to "y", 0x00DD to "Y",
        0x00DF to "ss", 0x00E6 to "ae", 0x00C6 to "AE", 0x0153 to "oe", 0x0152 to "OE", 0x0142 to "l", 0x0141 to "L",
        0x015B to "s", 0x015A to "S", 0x017A to "z", 0x0179 to "Z", 0x017C to "z", 0x017B to "Z",
        0x0107 to "c", 0x0106 to "C", 0x0144 to "n", 0x0143 to "N",
        0x010D to "c", 0x010C to "C", 0x0161 to "s", 0x0160 to "S", 0x017E to "z", 0x017D to "Z",
        // Punctuation / spaces
        0x00A0 to " ", 0x2007 to " ", 0x202F to " ", 0x0009 to " ",
        0x2018 to "'", 0x2019 to "'", 0x201A to "'", 0x2032 to "'",
        0x201C to "\"", 0x201D to "\"", 0x201E to "\"",
        0x2013 to "-", 0x2014 to "-", 0x2212 to "-",
        0x2026 to "...", 0x00B7 to ".",
    )

    private val COMBINING_MARKS = Regex("[̀-ͯ]")

    /**
     * Turkish-aware search normalisation, per Unicode code point (no Unicode normalisation first):
     * 1. FOLD_TABLE hit -> its ASCII replacement (ç->c, ğ->g, ı/İ/I->i, ...).
     * 2. Other single non-ASCII chars -> NFD with combining marks U+0300..U+036F stripped.
     * 3. Lowercase (locale independent), then everything outside [a-z0-9] becomes a single space.
     */
    fun normalizeForSearch(text: String): String {
        val out = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            val cp = text.codePointAt(i)
            i += Character.charCount(cp)
            var s = FOLD_TABLE[cp] ?: String(Character.toChars(cp))
            if (s.length == 1 && s[0].code > 0x7F) {
                s = COMBINING_MARKS.replace(Normalizer.normalize(s, Normalizer.Form.NFD), "")
            }
            // Iterate code points (like the TS `for...of`), so a non-BMP char becomes one space, not two.
            val lower = s.lowercase()
            var j = 0
            while (j < lower.length) {
                val lc = lower.codePointAt(j)
                j += Character.charCount(lc)
                out.append(if (lc in 'a'.code..'z'.code || lc in '0'.code..'9'.code) lc.toChar() else ' ')
            }
        }
        return out.toString()
    }

    /** Raw tokens: normalised text split on spaces (no stop words, no stemming). */
    fun rawTokens(text: String): List<String> =
        normalizeForSearch(text).split(' ').filter { it.isNotEmpty() }

    // ------------------------------------------------------------------ stop words

    /**
     * Normalised stop-word lists. Words that matter in an emergency ("yok", "not", "no", "help") are not stop
     * words; "su" is excluded because "şu" (that) and "su" (water) fold to the same token.
     */
    private val TR = listOf(
        "acaba", "ama", "ancak", "bana", "beni", "ben", "benim", "bile", "bir", "biri", "birsey", "biz", "bize",
        "bizim", "bu", "buna", "bunu", "bunun", "da", "daha", "de", "diye", "en", "gibi", "hem", "hep", "her",
        "icin", "ile", "ise", "kadar", "ki", "kim", "mi", "mu", "na", "ne", "neden", "nasil", "nerede", "nereye",
        "niye", "o", "olan", "olarak", "on", "ona", "onu", "onun", "sen", "seni", "siz", "size", "sizin",
        "sey", "seyi", "ve", "veya", "ya", "yani", "zaten", "lutfen",
        "yapmaliyim", "yapmali", "yapmaliyiz", "yapayim", "yapalim", "yapilir", "yapilmali", "yapmam", "yapmamiz",
        "etmeliyim", "etmeli", "etmeliyiz", "olur", "olursa", "midir", "mudur",
        // Question copulas: "X nedir?" must not match a passage on "nedir" alone (same list as packages/core).
        "nedir", "nelerdir",
        // Fillers that otherwise dilute relevance coverage ("Ne zaman ...?", "... var mı?", "Hangi ...?").
        "var", "zaman", "hangi",
    )

    private val EN = listOf(
        "a", "about", "am", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "could", "did", "do",
        "does", "doing", "for", "from", "had", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its",
        "me", "my", "of", "on", "or", "our", "please", "should", "so", "than", "that", "the", "their", "them",
        "then", "there", "these", "they", "this", "those", "to", "us", "was", "we", "were", "what", "when",
        "where", "which", "who", "why", "will", "with", "would", "you", "your",
        // Fillers that otherwise dilute relevance coverage ("trapped under debris", "what goes in a go bag").
        "under", "go", "goes", "going", "get", "got", "now", "just", "also", "very", "really", "any", "some", "here",
    )

    val STOPWORDS: Map<Lang, Set<String>> = mapOf(Lang.TR to TR.toHashSet(), Lang.EN to EN.toHashSet())

    /** Union of both lists, used when the language is unknown. */
    val STOPWORDS_ANY: Set<String> = (TR + EN).toHashSet()

    fun isStopword(token: String, lang: Lang?): Boolean =
        (if (lang == null) STOPWORDS_ANY else STOPWORDS.getValue(lang)).contains(token)

    // ------------------------------------------------------------------ stemming

    /** Turkish stems are a fixed 5-character prefix. */
    const val TR_PREFIX_LEN = 5

    /**
     * Light deterministic stemming. tr: prefix truncation to 5 chars. en: strip a few inflections, keeping a
     * stem of at least 4 chars. Tokens containing digits are never stemmed; null lang = no stemming.
     */
    fun stem(token: String, lang: Lang?): String {
        if (lang == null || token.any { it in '0'..'9' }) return token
        return when (lang) {
            Lang.TR -> if (token.length > TR_PREFIX_LEN) token.substring(0, TR_PREFIX_LEN) else token
            Lang.EN -> stemEn(token)
        }
    }

    private val EN_ES_SUFFIX = Regex("(?:sh|ch|x|z)es$")

    private fun stemEn(t: String): String {
        if (t.length <= 3) return t
        if (t.endsWith("ies") && t.length > 4) return t.dropLast(3) + "y"
        if (t.endsWith("sses")) return t.dropLast(2)
        if (t.endsWith("ss") || t.endsWith("us") || t.endsWith("is")) return t
        if (t.endsWith("ing") && t.length >= 7) return undouble(t.dropLast(3))
        if (t.endsWith("ed") && t.length >= 6) return undouble(t.dropLast(2))
        if (t.endsWith("es") && t.length >= 5 && EN_ES_SUFFIX.containsMatchIn(t)) return t.dropLast(2)
        if (t.endsWith("s") && t.length >= 4) return t.dropLast(1)
        return t
    }

    /** "stopp" -> "stop", "dropp" -> "drop" (but keep "fall", "kill", "press"). */
    private fun undouble(s: String): String {
        val n = s.length
        if (n >= 3 && s[n - 1] == s[n - 2] && s[n - 1] !in "lsz") return s.dropLast(1)
        return s
    }
}
