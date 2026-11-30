package app.iris.feature.guide

import app.iris.core.guard.AnswerGuard
import app.iris.core.retrieval.Lang
import app.iris.core.retrieval.Passage
import app.iris.core.retrieval.RetrievalHit
import app.iris.core.validator.ParseJsonResult
import app.iris.core.validator.parseModelJson
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/**
 * spec/prompts/guide_answer.json rendering and output validation. Rendering follows
 * packages/core/src/prompts.ts: `{{name}}` takes a trusted, single-line value; `{{data:name}}` wraps untrusted
 * text (the question, the passages) in a `<<<DATA name=...>>>` fence that the data cannot close.
 */
internal class GuidePromptTemplate(
    val id: String,
    val version: String,
    val system: String,
    val userTemplate: String,
    /** output_schema as JSON text, appended to the prompt by [app.iris.firebase.Ai]. */
    val outputSchema: String?,
) {
    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun parseOrNull(text: String?): GuidePromptTemplate? {
            if (text.isNullOrBlank()) return null
            return try {
                val o = json.parseToJsonElement(text).jsonObject
                val system = (o["system"] as? JsonPrimitive)?.contentOrNull ?: return null
                val user = (o["user_template"] as? JsonPrimitive)?.contentOrNull ?: return null
                GuidePromptTemplate(
                    id = (o["id"] as? JsonPrimitive)?.contentOrNull ?: "guide_answer",
                    version = (o["version"] as? JsonPrimitive)?.contentOrNull ?: "",
                    system = system,
                    userTemplate = user,
                    outputSchema = o["output_schema"]?.toString(),
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

internal object PromptRender {
    private const val DATA_FENCE_OPEN = "<<<DATA name="
    private const val DATA_FENCE_CLOSE = "<<<END DATA>>>"

    private val LT_LOOKALIKES = Regex("[\uFF1C\uFE64\u2039\u2329\u27E8\u3008\u276E\u02C2]")
    private val CONTROL_CHARS = Regex("[\u0000-\u0008\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]")
    private val ZERO_WIDTH_BETWEEN_LT = Regex("<[\u200B-\u200D\u2060\uFEFF]+(?=<)")
    private val CRLF = Regex("\r\n?")
    private val PLACEHOLDER = Regex("\\{\\{\\s*(data:)?\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\}\\}")
    private val NEWLINES = Regex("\n+")

    /** Makes [value] unable to open or close a data fence. */
    fun neutralise(value: String): String {
        var s = CRLF.replace(value, "\n")
        s = CONTROL_CHARS.replace(s, "")
        s = LT_LOOKALIKES.replace(s, "<")
        s = ZERO_WIDTH_BETWEEN_LT.replace(s, "<")
        while (s.contains("<<<")) s = s.replace("<<<", "< < <")
        return s
    }

    private fun safeName(name: String): String {
        val n = name.replace(Regex("[^A-Za-z0-9_-]"), "_").take(40)
        return n.ifEmpty { "data" }
    }

    fun fenceData(name: String, value: String): String =
        "$DATA_FENCE_OPEN${safeName(name)}>>>\n${neutralise(value)}\n$DATA_FENCE_CLOSE"

    /** Renders system and user text. Missing variables and data variables in system throw. */
    fun render(t: GuidePromptTemplate, vars: Map<String, String>): Pair<String, String> {
        fun fill(text: String, inSystem: Boolean): String = PLACEHOLDER.replace(text) { m ->
            val isData = m.groupValues[1].isNotEmpty()
            val name = m.groupValues[2]
            val value = vars[name] ?: throw IllegalArgumentException("missing prompt variable \"$name\"")
            if (isData) {
                require(!inSystem) { "data variable \"$name\" not allowed in system" }
                fenceData(name, value)
            } else {
                NEWLINES.replace(neutralise(value), " ")
            }
        }
        return fill(t.system, inSystem = true) to fill(t.userTemplate, inSystem = false)
    }

    /** `[id] text` per line, inner newlines collapsed (formatPassagesForPrompt in core). */
    fun formatPassages(passages: List<Passage>): String = passages.joinToString("\n") { p ->
        val id = p.id.replace(Regex("[\\[\\]\\s]"), "")
        val text = p.text.replace(Regex("\\s*\n\\s*"), " ").trim()
        "[$id] $text"
    }

    fun guideAnswerVars(question: String, passages: List<Passage>, lang: Lang): Map<String, String> = mapOf(
        "lang" to lang.code,
        "not_in_guide" to AnswerGuard.notInGuide(lang),
        "question" to question,
        "passages" to formatPassages(passages),
    )
}

/** Validated guide_answer model output. */
internal data class GuideAnswerOutput(val answer: String, val passageIds: List<String>, val inGuide: Boolean)

internal object GuideAnswerParser {
    const val MAX_ANSWER = 1200
    private const val MAX_IDS = 3

    /**
     * Parses and validates the reply against the guide_answer output_schema. Returns null when the reply is
     * not one JSON object with `answer` (string <= 1200), `passage_ids` (<= 3 strings) and `in_guide`
     * (boolean). Text or code fences around the object are ignored: extraction is the core parseModelJson
     * (first balanced JSON value), the same as the web and iOS apps.
     */
    fun parse(raw: String, maxAnswer: Int = MAX_ANSWER): GuideAnswerOutput? {
        val obj = (parseModelJson(raw) as? ParseJsonResult.Ok)?.value as? JsonObject ?: return null

        val answerEl = obj["answer"] as? JsonPrimitive ?: return null
        if (!answerEl.isString) return null
        val answer = answerEl.content
        if (answer.length > maxAnswer) return null

        val inGuide = (obj["in_guide"] as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull ?: return null

        val idsEl = obj["passage_ids"] as? JsonArray ?: return null
        if (idsEl.size > MAX_IDS) return null
        val ids = idsEl.map { el ->
            val p = el as? JsonPrimitive ?: return null
            if (!p.isString) return null
            p.content
        }
        return GuideAnswerOutput(answer, ids, inGuide)
    }
}

/**
 * Share of an answer's letters/digits that sit inside verbatim passage quotes (>= [AnswerGuard.MIN_QUOTE_CHARS]
 * chars, greedy longest match left to right, whitespace collapsed). Mirrors apps/web/src/features/guide/highlight.ts
 * (quotedRanges + quotedCoverage) and the web's MIN_QUOTED_COVERAGE.
 */
internal object QuoteCoverage {
    const val MIN_COVERAGE = 0.75

    private fun isWord(cp: Int): Boolean = Character.isLetterOrDigit(cp) ||
        Character.getType(cp).let { it == Character.LETTER_NUMBER.toInt() || it == Character.OTHER_NUMBER.toInt() }

    private fun countWord(s: String): Int {
        var n = 0
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            if (isWord(cp)) n++
            i += Character.charCount(cp)
        }
        return n
    }

    fun coverage(answer: String, passages: List<String>, min: Int = AnswerGuard.MIN_QUOTE_CHARS): Double {
        val text = AnswerGuard.collapseWhitespace(answer)
        val total = countWord(text)
        if (total == 0) return 0.0
        val srcs = passages.map { AnswerGuard.collapseWhitespace(it) }.filter { it.length >= min }
        if (srcs.isEmpty() || text.length < min) return 0.0
        fun inAny(frag: String) = srcs.any { it.contains(frag) }
        var inside = 0
        var i = 0
        while (i + min <= text.length) {
            val w = text.substring(i, i + min)
            if (countWord(w) == 0 || !inAny(w)) {
                i++
                continue
            }
            var end = i + min
            while (end < text.length && inAny(text.substring(i, end + 1))) end++
            inside += countWord(text.substring(i, end))
            i = end
        }
        return inside.toDouble() / total
    }
}

/** Outcome of checking a "longer explanation" reply (spec/prompts/guide_explain.json). */
internal sealed interface ExplainCheck {
    data class Accepted(val text: String, val quotedIds: Set<String>) : ExplainCheck
    data class Rejected(val reason: FallbackReason) : ExplainCheck
}

/**
 * Guard for the online "longer explanation": the same rules as the short answer, with a longer limit.
 * The reply must match the guide_explain output_schema, keep at most [MAX_SENTENCES] sentences (extra sentences
 * are cut, never rewritten), contain at least one exact passage substring (AnswerGuard) and be mostly verbatim
 * guide text (QuoteCoverage). Anything else -> the passages are shown instead.
 */
internal object ExplainGuard {
    const val MAX_SENTENCES = 8
    const val MAX_ANSWER = 2400

    /** End of a sentence: terminal punctuation, optional closing quotes/brackets, then whitespace. */
    private val SENTENCE_END = Regex("[.!?\u2026]+[\"'\u00BB\u201D\u2019)\\]]*\\s+")

    /** The first [max] sentences of [text], cut at a sentence boundary (the kept text is unchanged). */
    fun firstSentences(text: String, max: Int = MAX_SENTENCES): String {
        val t = text.trim()
        var count = 0
        for (m in SENTENCE_END.findAll(t)) {
            count++
            if (count == max) return t.substring(0, m.range.first + m.value.trimEnd().length).trim()
        }
        return t
    }

    fun sentenceCount(text: String): Int {
        val t = text.trim()
        if (t.isEmpty()) return 0
        return SENTENCE_END.findAll(t).count() + 1
    }

    fun check(raw: String, hits: List<RetrievalHit>): ExplainCheck {
        if (hits.isEmpty()) return ExplainCheck.Rejected(FallbackReason.MODEL_NOT_IN_GUIDE)
        val parsed = GuideAnswerParser.parse(raw, MAX_ANSWER)
            ?: return ExplainCheck.Rejected(FallbackReason.INVALID_OUTPUT)
        if (!parsed.inGuide || AnswerGuard.isNotInGuide(parsed.answer)) {
            return ExplainCheck.Rejected(FallbackReason.MODEL_NOT_IN_GUIDE)
        }
        val limited = firstSentences(parsed.answer)
        val guard = AnswerGuard.guardAnswer(limited, hits)
        val text = guard.answer
        if (!guard.quoted || text == null) return ExplainCheck.Rejected(FallbackReason.NOT_QUOTED)
        if (QuoteCoverage.coverage(text, hits.map { it.passage.text }) < QuoteCoverage.MIN_COVERAGE) {
            return ExplainCheck.Rejected(FallbackReason.NOT_QUOTED)
        }
        return ExplainCheck.Accepted(text, guard.quotedPassageIds.toSet())
    }
}
