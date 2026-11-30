package app.iris.feature.prepare

import app.iris.core.codec.EncodeResult
import app.iris.core.codec.SMS_BUDGET
import app.iris.core.codec.StatusFields
import app.iris.core.codec.StatusState
import app.iris.core.codec.buildSmsBody
import app.iris.core.codec.encodeStatus
import app.iris.core.codec.foldAscii
import app.iris.core.codec.foldName
import app.iris.core.codec.isoMinuteFromEpochMillis

/**
 * Pre-filled "I'm safe" status for the out-of-area contact (parity with web prepare/statusTemplate.ts).
 * The code is built by the core encoder with state S at the moment the user taps, so its time is current.
 * The body goes to the system SMS composer; the user sends it. Location is never added here.
 */
internal object SafeTemplate {
    enum class LineLang { TR, EN }

    sealed interface Result {
        data class Ok(val code: String, val body: String) : Result
        data class Err(val message: String) : Result
    }

    /** GSM 03.38 extension-table chars (2 septets each) plus backtick; dropped from the readable line. */
    private const val GSM_UNSAFE = "|^{}[]~\\`"

    fun lineLangFor(language: String?): LineLang = if (language?.lowercase() == "tr") LineLang.TR else LineLang.EN

    /** Readable ASCII line that restates only the encoded fields (Turkish is folded so the SMS stays GSM-7). */
    fun humanLine(name: String?, people: Int?, lang: LineLang): String {
        val parts = mutableListOf<String>()
        parts += if (lang == LineLang.TR) "Iyiyim." else "I'm safe."
        people?.takeIf { it > 0 }?.let { parts += if (lang == LineLang.TR) "Yanimda $it kisi." else "$it people with me." }
        name?.takeIf { it.isNotBlank() }?.let { parts += "- $it" }
        return parts.joinToString(" ")
    }

    /**
     * Build the code and SMS body. [people] outside 0-9 is left out. [nowMillis] defaults to the current time
     * and must be re-read at tap time by callers.
     */
    fun build(name: String, people: Int?, lang: LineLang, nowMillis: Long = System.currentTimeMillis()): Result {
        val folded = foldName(name).ifEmpty { null }
        val fields = StatusFields(
            state = StatusState.S,
            people = people?.takeIf { it in 0..9 },
            t = isoMinuteFromEpochMillis(nowMillis),
            name = folded,
        )
        return when (val enc = encodeStatus(fields)) {
            is EncodeResult.Err -> Result.Err(enc.message)
            is EncodeResult.Ok -> Result.Ok(enc.code, fittingBody(enc.code, humanLine(folded, fields.people, lang)))
        }
    }

    /**
     * `<code> <line>` fitted to one GSM-7 SMS by septets: each `|` in the code costs 2 septets, so the
     * character budget given to core's buildSmsBody shrinks by that amount.
     */
    fun fittingBody(code: String, line: String): String {
        val safe = foldAscii(line).map { c -> if (c.code !in 0x20..0x7E || c in GSM_UNSAFE) ' ' else c }
            .joinToString("").replace(Regex("\\s+"), " ").trim()
        val ext = code.count { it in GSM_UNSAFE }
        return buildSmsBody(code, safe, maxOf(code.length, SMS_BUDGET - ext))
    }

    /** GSM-7 septet length of printable ASCII text. */
    fun septets(s: String): Int = s.length + s.count { it in GSM_UNSAFE && it != '`' }
}
