package app.iris.core.guard

import app.iris.core.retrieval.Lang
import app.iris.core.retrieval.Passage
import app.iris.core.retrieval.RetrievalHit

/**
 * Guide answer guard. Port of packages/core/src/guard.ts: a model answer is shown only when it quotes at least
 * one exact substring (>= 20 chars) of a retrieved passage; otherwise the passages are shown instead.
 */
object AnswerGuard {

    /** Fixed out-of-guide answers. Never paraphrase. */
    const val NOT_IN_GUIDE_TR = "Bu rehberde yok — 112'yi arayın"
    const val NOT_IN_GUIDE_EN = "Not in the guide — call 112"

    val NOT_IN_GUIDE: Map<Lang, String> = mapOf(Lang.TR to NOT_IN_GUIDE_TR, Lang.EN to NOT_IN_GUIDE_EN)

    fun notInGuide(lang: Lang): String = NOT_IN_GUIDE.getValue(lang)

    /** Minimum length of an exact passage substring the model answer must contain. */
    const val MIN_QUOTE_CHARS = 20

    private val LETTER_OR_NUMBER = Regex("[\\p{L}\\p{N}]")

    /** Matches JavaScript's `\s` (ECMAScript WhiteSpace + LineTerminator). */
    fun isJsWhitespace(c: Char): Boolean = when (c) {
        '\t', '\n', '\u000B', '\u000C', '\r', ' ', '\u00A0', '\u1680',
        '\u2028', '\u2029', '\u202F', '\u205F', '\u3000', '\uFEFF' -> true
        else -> c in '\u2000'..'\u200A'
    }

    private fun jsTrim(s: String): String = s.trim { isJsWhitespace(it) }

    /** Collapse every whitespace run (incl. NBSP and newlines) to one ASCII space, then trim. */
    fun collapseWhitespace(s: String): String {
        val out = StringBuilder(s.length)
        var inWs = false
        for (c in s) {
            if (isJsWhitespace(c)) {
                if (!inWs) out.append(' ')
                inWs = true
            } else {
                out.append(c)
                inWs = false
            }
        }
        return jsTrim(out.toString())
    }

    /** True when [answer] is exactly one of the NOT_IN_GUIDE strings (after whitespace collapsing). */
    fun isNotInGuide(answer: String): Boolean {
        val a = collapseWhitespace(answer)
        return a == NOT_IN_GUIDE_TR || a == NOT_IN_GUIDE_EN
    }

    /**
     * True when [haystack] contains a substring of [passage] at least [minQuote] chars long. Any such substring
     * contains a window of exactly minQuote chars, so checking every window is exact. Windows with no letter
     * or digit (only spaces or punctuation) do not count.
     */
    private fun containsQuote(haystack: String, passage: String, minQuote: Int): Boolean {
        if (passage.length < minQuote || haystack.length < minQuote) return false
        var i = 0
        while (i + minQuote <= passage.length) {
            val w = passage.substring(i, i + minQuote)
            if (LETTER_OR_NUMBER.containsMatchIn(w) && haystack.contains(w)) return true
            i++
        }
        return false
    }

    /**
     * Applies the guard.
     * - No hits -> answer null, quoted false, no passages (caller shows NOT_IN_GUIDE).
     * - Otherwise [GuardResult.fallbackPassages] is always the retrieved passages (hit order, deduped by id).
     * - An answer equal to a NOT_IN_GUIDE string passes through (whitespace collapsed) with quoted false.
     * - Otherwise the answer passes only if it contains an exact substring >= MIN_QUOTE_CHARS of a passage
     *   (both sides whitespace-collapsed). A passing answer is returned trimmed, never rewritten.
     * [minQuote] can only raise the threshold. Never throws.
     */
    fun guardAnswer(answer: String?, hits: List<RetrievalHit>, minQuote: Int? = null): GuardResult {
        if (hits.isEmpty()) return GuardResult(null, false, emptyList(), emptyList())

        val seen = HashSet<String>()
        val passages = ArrayList<Passage>()
        for (h in hits) if (seen.add(h.passage.id)) passages.add(h.passage)

        val text = jsTrim(answer.orEmpty())
        if (text.isEmpty()) return GuardResult(null, false, passages, emptyList())
        if (isNotInGuide(text)) return GuardResult(collapseWhitespace(text), false, passages, emptyList())

        val min = if (minQuote != null && minQuote >= 1) maxOf(MIN_QUOTE_CHARS, minQuote) else MIN_QUOTE_CHARS
        val hay = collapseWhitespace(text)
        val quotedIds = passages.filter { containsQuote(hay, collapseWhitespace(it.text), min) }.map { it.id }
        val quoted = quotedIds.isNotEmpty()
        return GuardResult(if (quoted) text else null, quoted, passages, quotedIds)
    }
}

data class GuardResult(
    /** The model answer when it passed the guard; null when the caller must show passages instead. */
    val answer: String?,
    /** True when the answer contains an exact substring (>= 20 chars) of a retrieved passage. */
    val quoted: Boolean,
    /** Retrieved passages: citations under a passing answer, or shown instead of a failing one. */
    val fallbackPassages: List<Passage>,
    /** Android extra (not in the TS result): ids of the passages the answer actually quotes. */
    val quotedPassageIds: List<String>,
)
