package app.iris.feature.composer

import app.iris.core.codec.foldAscii

/**
 * The SMS body handed to the system composer: `<code> <human line>`, all ASCII so the SMS stays GSM-7
 * (160 chars). Turkish characters would switch the SMS to UCS-2 (70 chars), so the Turkish line is written
 * in folded ASCII ("Iyiyim", "yanimda").
 *
 * The human line only restates the validated fields; it never adds advice or anything the user didn't choose.
 */
internal object SmsText {
    const val BUDGET = 160

    enum class LineLang(val tag: String) { TR("tr"), EN("en") }

    private class Phrases(
        val state: Map<StatusLetter, String>,
        val people: (Int) -> String,
        val injured: (Int) -> String,
        val building: Map<Int, String>,
        val needsPrefix: String,
        val needs: Map<NeedLetter, String>,
        val location: String,
        val from: String,
    )

    private val TR = Phrases(
        state = mapOf(
            StatusLetter.S to "Iyiyim.",
            StatusLetter.H to "Yardima ihtiyacim var.",
            StatusLetter.T to "Enkaz altindayim / mahsur kaldim.",
            StatusLetter.I to "Yanimda yarali var.",
            StatusLetter.U to "Durumum belirsiz.",
        ),
        people = { n -> "Yanimda $n kisi." },
        injured = { n -> "$n yarali." },
        building = mapOf(0 to "Bina saglam.", 1 to "Bina hasarli.", 2 to "Bina coktu.", 3 to "Disaridayiz."),
        needsPrefix = "Ihtiyac:",
        needs = mapOf(
            NeedLetter.W to "su",
            NeedLetter.F to "yiyecek",
            NeedLetter.M to "ilac",
            NeedLetter.X to "barinak",
            NeedLetter.C to "sarj",
            NeedLetter.E to "kurtarma",
        ),
        location = "Konum kodda.",
        from = "-",
    )

    private val EN = Phrases(
        state = mapOf(
            StatusLetter.S to "I'm safe.",
            StatusLetter.H to "I need help.",
            StatusLetter.T to "I'm trapped.",
            StatusLetter.I to "Injured person with me.",
            StatusLetter.U to "Status unclear.",
        ),
        people = { n -> "$n people with me." },
        injured = { n -> "$n injured." },
        building = mapOf(0 to "Building ok.", 1 to "Building damaged.", 2 to "Building collapsed.", 3 to "We are outside."),
        needsPrefix = "Need:",
        needs = mapOf(
            NeedLetter.W to "water",
            NeedLetter.F to "food",
            NeedLetter.M to "medicine",
            NeedLetter.X to "shelter",
            NeedLetter.C to "charging",
            NeedLetter.E to "rescue",
        ),
        location = "Location in code.",
        from = "-",
    )

    fun humanLine(f: CoreBridge.Validated, lang: LineLang): String {
        val p = if (lang == LineLang.TR) TR else EN
        val parts = mutableListOf<String>()
        parts += p.state.getValue(f.state)
        f.people?.takeIf { it > 0 }?.let { parts += p.people(it) }
        f.injured?.takeIf { it > 0 }?.let { parts += p.injured(it) }
        f.building?.let { b -> p.building[b]?.let { parts += it } }
        if (f.needs.isNotEmpty()) {
            parts += p.needsPrefix + " " + NeedLetter.entries.filter { it in f.needs }.joinToString(", ") { p.needs.getValue(it) } + "."
        }
        if (f.geohash != null) parts += p.location
        f.name?.takeIf { it.isNotBlank() }?.let { parts += "${p.from} $it" }
        return parts.joinToString(" ")
    }

    /** GSM 03.38 extension-table chars: each costs 2 septets (escape + char). `|` is one of them. */
    private const val GSM_EXTENSION = "|^{}[]~\\"

    /** GSM-7 length in septets for printable ASCII text (extension chars count twice). */
    fun septets(s: String): Int = s.length + s.count { it in GSM_EXTENSION }

    /**
     * `<code> <line>`, line trimmed with "..." so the whole body fits [budget] GSM-7 septets.
     * Non-ASCII and extension chars are dropped from the line (the code keeps its `|` separators).
     */
    fun body(code: String, line: String, budget: Int = BUDGET): String {
        val clean = line.filter { it.code in 0x20..0x7E && it !in GSM_EXTENSION && it != '`' }.replace(Regex("\\s+"), " ").trim()
        if (clean.isEmpty()) return code
        val room = budget - septets(code) - 1
        if (room <= 0) return code
        val fitted = if (clean.length > room) clean.take(maxOf(0, room - 3)).trimEnd() + "..." else clean
        return "$code $fitted"
    }

    /** How an optional translated line ended up in the SMS body. */
    enum class ExtraFit { NONE, FULL, SHORTENED, DROPPED }

    data class Fitted(val body: String, val extra: ExtraFit)

    /** Separator between the UI-language line and the translated line. */
    const val EXTRA_SEPARATOR = " / "

    /** A translated line shorter than this after shortening is dropped (a stub would only confuse). */
    const val MIN_EXTRA_CHARS = 16

    private val DIGITS = Regex("""\d+""")
    private val WS = Regex("\\s+")

    /** Same cleaning as [body]: printable ASCII only, no GSM extension chars or backticks, single spaces. */
    private fun clean(line: String): String =
        line.filter { it.code in 0x20..0x7E && it !in GSM_EXTENSION && it != '`' }.replace(WS, " ").trim()

    /**
     * ASCII-folds a translated human line for a GSM-7 SMS. Returns null when folding loses too much (a non-Latin
     * script) or when the translation brings in numbers the original line does not have.
     */
    fun foldTranslatedLine(translated: String, original: String): String? {
        val folded = clean(foldAscii(translated.replace('\n', ' ')))
        if (folded.isEmpty()) return null
        val before = translated.count { it.isLetter() }
        val after = folded.count { it.isLetter() }
        if (before == 0 || after < before * 0.8) return null
        val allowed = DIGITS.findAll(original).map { it.value }.toSet()
        if (DIGITS.findAll(folded).any { it.value !in allowed }) return null
        return folded
    }

    /**
     * `<code> <line>[ / <extra>]` within [budget] septets. The code and the UI-language line are fitted exactly as
     * [body] does and always win; the translated [extra] line is added only in the room left, shortened with "..."
     * when needed, and dropped when the line was already cut or fewer than [MIN_EXTRA_CHARS] chars would remain.
     */
    fun bodyWithExtra(code: String, line: String, extra: String?, budget: Int = BUDGET): Fitted {
        val base = body(code, line, budget)
        val cleanExtra = extra?.let(::clean).orEmpty()
        if (cleanExtra.isEmpty()) return Fitted(base, ExtraFit.NONE)
        val cleanLine = clean(line)
        if (cleanLine.isEmpty() || base != "$code $cleanLine") return Fitted(base, ExtraFit.DROPPED)
        val room = budget - septets(base) - EXTRA_SEPARATOR.length
        if (cleanExtra.length <= room) return Fitted(base + EXTRA_SEPARATOR + cleanExtra, ExtraFit.FULL)
        val cut = cleanExtra.take(maxOf(0, room - 3)).trimEnd()
        if (cut.length < MIN_EXTRA_CHARS) return Fitted(base, ExtraFit.DROPPED)
        return Fitted(base + EXTRA_SEPARATOR + cut + "...", ExtraFit.SHORTENED)
    }

    /** True when every char is printable ASCII (GSM-7 encodable). */
    fun isAscii(s: String): Boolean = s.all { it.code in 0x20..0x7E }
}
