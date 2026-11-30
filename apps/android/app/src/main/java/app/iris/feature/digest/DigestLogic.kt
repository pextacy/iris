package app.iris.feature.digest

import app.iris.core.codec.decodeAll
import app.iris.core.validator.ParseJsonResult
import app.iris.core.validator.parseModelJson
import app.iris.feature.composer.PromptText
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.net.URI

/**
 * Pure helpers for the announcement digest and translation (no Android, no Firebase). Mirrors
 * apps/web/src/features/digest/logic.ts.
 *
 * Model output is never trusted: digest lines are cut to the schema limits, links are kept only when they appear
 * verbatim in the announcement, and numbers in a line that do not occur in the announcement mark that line as
 * unverified. Translations must keep every Iris status code exactly.
 */
internal object DigestLimits {
    /** Announcement text sent to the model is cut at this many characters. */
    const val MAX_ANNOUNCEMENT_CHARS = 12_000
    /** Translation input is cut at this many characters (output schema allows 2000). */
    const val MAX_TRANSLATE_CHARS = 2_000
    const val MAX_DIGEST_LINES = 3
    const val MAX_LINE_CHARS = 160
    const val MAX_MODEL_LINKS = 3
    const val MAX_LOCAL_LINKS = 10
    const val MAX_SOURCE_CHARS = 80
}

/** A spec/prompts/<id>.json template. */
internal data class PromptTemplate(val id: String, val system: String, val userTemplate: String, val outputSchema: String?) {
    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun parseOrNull(text: String?): PromptTemplate? {
            if (text.isNullOrBlank()) return null
            return try {
                val o = json.parseToJsonElement(text).jsonObject
                PromptTemplate(
                    id = (o["id"] as? JsonPrimitive)?.contentOrNull ?: "",
                    system = (o["system"] as? JsonPrimitive)?.contentOrNull ?: return null,
                    userTemplate = (o["user_template"] as? JsonPrimitive)?.contentOrNull ?: return null,
                    outputSchema = o["output_schema"]?.toString(),
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

/** A rendered prompt: trusted system text plus user text with untrusted input fenced as DATA. */
internal data class RenderedPrompt(val system: String, val user: String)

// ------------------------------------------------------------------------------------------------ links

/** A link exactly as written in the announcement, plus a safe http(s) href. */
internal data class ExtractedLink(val text: String, val href: String, val host: String)

internal object Links {
    private val URL_RE = Regex("""\b(?:https?://|www\.)[^\s<>"'`]+""", RegexOption.IGNORE_CASE)
    private const val TRAILING = ".,;:!?'\"»”’)]}"

    private fun trimUrl(raw: String): String {
        var s = raw
        while (s.isNotEmpty() && s.last() in TRAILING) {
            if (s.endsWith(")") && s.count { it == '(' } >= s.count { it == ')' }) break
            s = s.dropLast(1)
        }
        return s
    }

    /** Turns a URL as written into a safe http(s) link, or null (other schemes, user-info tricks, bad hosts). */
    fun toSafeHref(text: String): ExtractedLink? {
        val candidate = if (text.startsWith("www.", ignoreCase = true)) "https://$text" else text
        return try {
            val u = URI(candidate)
            val scheme = u.scheme?.lowercase() ?: return null
            if (scheme != "https" && scheme != "http") return null
            if (u.rawUserInfo != null) return null
            val host = u.host?.lowercase() ?: return null
            if (!host.contains('.')) return null
            ExtractedLink(text = text, href = u.normalize().toASCIIString(), host = host)
        } catch (_: Exception) {
            null
        }
    }

    /** Distinct http(s)/www links in [text], in order of appearance (deterministic, works offline). */
    fun extract(text: String, max: Int = DigestLimits.MAX_LOCAL_LINKS): List<ExtractedLink> {
        val out = mutableListOf<ExtractedLink>()
        val seen = HashSet<String>()
        for (m in URL_RE.findAll(text)) {
            val link = toSafeHref(trimUrl(m.value)) ?: continue
            if (!seen.add(link.href)) continue
            out += link
            if (out.size >= max) break
        }
        return out
    }

    /** Model links first, then remaining locally found links, without duplicates. */
    fun merge(model: List<ExtractedLink>, local: List<ExtractedLink>): List<ExtractedLink> {
        val seen = model.map { it.href }.toSet()
        return model + local.filter { it.href !in seen }
    }
}

// ------------------------------------------------------------------------------------------------ numbers

internal object Numbers {
    private val JOIN = Regex("""(\d)[\s.\-/()]+(?=\d)""")
    private val RUN = Regex("""\d{2,}""")

    private fun digitRuns(s: String): List<String> = RUN.findAll(JOIN.replace(s, "$1")).map { it.value }.toList()

    /** Numbers (>= 2 digits) in [line] that do not occur in [announcement] (phone numbers, times, counts). */
    fun unknown(line: String, announcement: String): List<String> {
        val haystack = digitRuns(announcement).joinToString("|")
        return digitRuns(line).filter { !haystack.contains(it) }
    }
}

// ------------------------------------------------------------------------------------------------ digest

internal data class DigestLine(
    val text: String,
    /** Numbers in this line that are not in the announcement. Non-empty means "check the original". */
    val unknownNumbers: List<String>,
)

internal data class DigestParsed(
    val lines: List<DigestLine>,
    /** Model links that appear verbatim in the announcement. */
    val links: List<ExtractedLink>,
    /** Model links dropped because they are not in the announcement. */
    val droppedLinks: Int,
)

internal object DigestParser {
    private val CONTROL = Regex("[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069]")
    private val BULLET = Regex("""^\s*(?:[-*•·]|\d+[.)])\s+""")
    private val WS = Regex("""\s+""")

    fun cutLine(s: String): String {
        val clean = WS.replace(CONTROL.replace(s, " "), " ").trim()
        val max = DigestLimits.MAX_LINE_CHARS
        if (clean.length <= max) return clean
        val slice = clean.take(max - 1)
        val sp = slice.lastIndexOf(' ')
        return (if (sp > max * 0.6) slice.take(sp) else slice).trimEnd() + "…"
    }

    /**
     * Validates digest output against spec/prompts/digest.json output_schema: one object with `lines` (array of
     * strings) and optional `links`. At most 3 non-empty lines are kept. Null when unusable.
     */
    fun parse(text: String, announcement: String): DigestParsed? {
        val obj = (parseModelJson(text) as? ParseJsonResult.Ok)?.value as? JsonObject ?: return null
        val rawLines = obj["lines"] as? JsonArray ?: return null
        val lines = mutableListOf<DigestLine>()
        for (el in rawLines) {
            val p = el as? JsonPrimitive ?: continue
            if (!p.isString) continue
            val t = cutLine(BULLET.replace(p.content, ""))
            if (t.isEmpty()) continue
            lines += DigestLine(t, Numbers.unknown(t, announcement))
            if (lines.size >= DigestLimits.MAX_DIGEST_LINES) break
        }
        if (lines.isEmpty()) return null

        val links = mutableListOf<ExtractedLink>()
        var dropped = 0
        val seen = HashSet<String>()
        (obj["links"] as? JsonArray)?.forEach { el ->
            if (links.size >= DigestLimits.MAX_MODEL_LINKS) return@forEach
            val p = el as? JsonPrimitive ?: return@forEach
            if (!p.isString) return@forEach
            val raw = p.content.trim()
            if (raw.isEmpty()) return@forEach
            val link = if (raw.length >= 4 && announcement.contains(raw)) Links.toSafeHref(raw) else null
            if (link == null) {
                dropped++
                return@forEach
            }
            if (seen.add(link.href)) links += link
        }
        return DigestParsed(lines, links, dropped)
    }
}

// ------------------------------------------------------------------------------------------------ translation

/** A translation target. [prompt] is the English name sent to the model; [label] is the endonym shown. */
internal data class TargetLanguage(val code: String, val prompt: String, val label: String, val rtl: Boolean = false, val latin: Boolean = true)

internal object Languages {
    /** Languages family members commonly use in Türkiye (same list as the web desk). */
    val TARGETS: List<TargetLanguage> = listOf(
        TargetLanguage("tr", "Turkish", "Türkçe"),
        TargetLanguage("en", "English", "English"),
        TargetLanguage("ar", "Arabic", "العربية", rtl = true, latin = false),
        TargetLanguage("kmr", "Kurdish (Kurmanji, Latin script)", "Kurdî (Kurmancî)"),
        TargetLanguage("fa", "Persian", "فارسی", rtl = true, latin = false),
        TargetLanguage("ru", "Russian", "Русский", latin = false),
        TargetLanguage("uk", "Ukrainian", "Українська", latin = false),
        TargetLanguage("az", "Azerbaijani", "Azərbaycanca"),
        TargetLanguage("de", "German", "Deutsch"),
        TargetLanguage("fr", "French", "Français"),
        TargetLanguage("es", "Spanish", "Español"),
    )

    /** Languages whose text survives ASCII folding, so a translated line can go into a GSM-7 SMS. */
    val SMS_TARGETS: List<TargetLanguage> = TARGETS.filter { it.latin }

    fun find(code: String): TargetLanguage = TARGETS.firstOrNull { it.code == code } ?: TARGETS[1]

    fun promptName(uiLang: String): String = if (uiLang == "tr") "Turkish" else "English"
}

internal data class TranslationParsed(
    val text: String,
    /** Codes in the original that are missing or changed in the translation. */
    val missingCodes: List<String>,
)

internal object TranslateParser {
    private val CONTROL = Regex("[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]")

    fun statusCodesIn(text: String): List<String> = decodeAll(text).map { it.code.uppercase() }

    /** Validates translate output against spec/prompts/translate.json output_schema (`{"text": string}`). */
    fun parse(text: String, original: String): TranslationParsed? {
        val obj = (parseModelJson(text) as? ParseJsonResult.Ok)?.value as? JsonObject ?: return null
        val p = obj["text"] as? JsonPrimitive ?: return null
        if (!p.isString) return null
        val out = CONTROL.replace(p.content, "").trim()
        if (out.isEmpty()) return null
        val max = DigestLimits.MAX_TRANSLATE_CHARS
        val clipped = if (out.length > max) out.take(max - 1) + "…" else out
        val kept = statusCodesIn(clipped).toSet()
        val missing = decodeAll(original).map { it.code }.filter { it.uppercase() !in kept }
        return TranslationParsed(clipped, missing)
    }
}

// ------------------------------------------------------------------------------------------------ prompts

internal object CloudPrompts {
    /** digest.json: announcement fenced as DATA; [outLang] and [source] are single-line plain values. */
    fun digest(t: PromptTemplate, announcement: String, outLang: String, source: String): RenderedPrompt {
        val (system, user) = PromptText.renderPair(
            t.system,
            t.userTemplate,
            plain = mapOf(
                "lang" to Languages.promptName(outLang),
                "source" to source.trim().take(DigestLimits.MAX_SOURCE_CHARS).ifEmpty { "not given" },
            ),
            data = mapOf("announcement" to announcement.take(DigestLimits.MAX_ANNOUNCEMENT_CHARS)),
        )
        return RenderedPrompt(system, user)
    }

    /** translate.json: text fenced as DATA. */
    fun translate(t: PromptTemplate, text: String, target: TargetLanguage, sourceLang: String = "auto-detect"): RenderedPrompt {
        val (system, user) = PromptText.renderPair(
            t.system,
            t.userTemplate,
            plain = mapOf("source_lang" to sourceLang, "target_lang" to target.prompt),
            data = mapOf("text" to text.take(DigestLimits.MAX_TRANSLATE_CHARS)),
        )
        return RenderedPrompt(system, user)
    }
}
