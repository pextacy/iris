package app.iris.core.board

/**
 * Human-readable board lines in Turkish and English (port of the text helpers in packages/core/src/board.ts).
 * Output must stay identical to the TS core so the same status reads the same on every platform.
 */
object BoardText {
    val STATE_LABELS: Map<BoardLang, Map<String, String>> = mapOf(
        BoardLang.TR to mapOf("S" to "güvende", "H" to "yardım lazım", "T" to "enkaz altında", "I" to "yanında yaralı var", "U" to "durumu bilinmiyor"),
        BoardLang.EN to mapOf("S" to "safe", "H" to "needs help", "T" to "trapped", "I" to "with an injured person", "U" to "status unknown"),
    )

    val BUILDING_LABELS: Map<BoardLang, Map<Int, String>> = mapOf(
        BoardLang.TR to mapOf(0 to "bina sağlam", 1 to "bina hasarlı", 2 to "bina yıkık", 3 to "dışarıda"),
        BoardLang.EN to mapOf(0 to "building OK", 1 to "building damaged", 2 to "building collapsed", 3 to "outside"),
    )

    val NEED_LABELS: Map<BoardLang, Map<Char, String>> = mapOf(
        BoardLang.TR to mapOf('W' to "su", 'F' to "yiyecek", 'M' to "ilaç", 'X' to "barınak", 'C' to "şarj", 'E' to "kurtarma"),
        BoardLang.EN to mapOf('W' to "water", 'F' to "food", 'M' to "medicine", 'X' to "shelter", 'C' to "charging", 'E' to "rescue"),
    )

    private val UNNAMED = mapOf(BoardLang.TR to "İsimsiz", BoardLang.EN to "Unnamed")

    fun stateLabel(state: String, lang: BoardLang): String = STATE_LABELS.getValue(lang)[state] ?: state

    fun needLabels(needs: String, lang: BoardLang): List<String> = needs.map { NEED_LABELS.getValue(lang)[it] ?: it.toString() }

    /** Display name; unnamed rows show the CRC chars so two anonymous rows can be told apart. */
    fun displayName(name: String?, code: String, lang: BoardLang): String {
        if (!name.isNullOrBlank()) return name.trim()
        val crc = Board.crcOf(code)
        val base = UNNAMED.getValue(lang)
        return if (crc.isNotEmpty()) "$base ($crc)" else base
    }

    fun displayName(entry: BoardEntry, lang: BoardLang): String = displayName(entry.name, entry.code, lang)

    /** "5 dk önce" / "5 min ago"; falls back to "YYYY-MM-DD HH:mm UTC" beyond a day or in the future. */
    fun formatTime(t: String, lang: BoardLang, relative: Boolean = true, nowMs: Long = System.currentTimeMillis()): String {
        val ms = BoardTime.epochMinuteMs(t) ?: return ""
        val utc = BoardTime.formatUtc(t)
        if (!relative) return utc
        val diffMin = Math.floorDiv(nowMs - ms, 60_000L)
        if (diffMin < -1 || diffMin >= 24 * 60) return utc
        if (diffMin < 1) return if (lang == BoardLang.TR) "az önce" else "just now"
        if (diffMin < 60) return if (lang == BoardLang.TR) "$diffMin dk önce" else "$diffMin min ago"
        val h = diffMin / 60
        return if (lang == BoardLang.TR) "$h sa önce" else "$h h ago"
    }

    /** Details part, e.g. "yardım lazım, 2 kişi, bina yıkık, ihtiyaç: su, ilaç". */
    fun describe(
        state: String,
        people: Int?,
        injured: Int?,
        building: Int?,
        needs: String,
        geohash: String?,
        lang: BoardLang,
        includeLocation: Boolean = true,
    ): String {
        val tr = lang == BoardLang.TR
        val parts = ArrayList<String>()
        parts.add(stateLabel(state, lang))
        if (people != null) {
            parts.add(
                if (tr) (if (people == 0) "yalnız" else "$people kişi")
                else (if (people == 0) "alone" else "$people ${if (people == 1) "person" else "people"}")
            )
        }
        if (injured != null) {
            parts.add(
                if (tr) (if (injured == 0) "yaralı yok" else "$injured yaralı")
                else (if (injured == 0) "no one injured" else "$injured injured")
            )
        }
        if (building != null) BUILDING_LABELS.getValue(lang)[building]?.let(parts::add)
        if (needs.isNotEmpty()) {
            val names = needLabels(needs, lang).joinToString(", ")
            parts.add(if (tr) "ihtiyaç: $names" else "needs: $names")
        }
        if (!geohash.isNullOrEmpty() && includeLocation) parts.add(if (tr) "konum paylaşıldı" else "location shared")
        return parts.joinToString(", ")
    }

    fun describe(e: BoardEntry, lang: BoardLang, includeLocation: Boolean = true): String =
        describe(e.state, e.people, e.injured, e.building, e.needs, e.geohash, lang, includeLocation)

    enum class TimeMode { NONE, UTC, RELATIVE }

    /**
     * One line, e.g. tr "Ayse: yardım lazım, 2 kişi, bina yıkık" / en "Ayse: needs help, 2 people, building collapsed".
     * Names come from the code and are ASCII-folded (diacritics are not restored).
     */
    fun line(
        e: BoardEntry,
        lang: BoardLang,
        time: TimeMode = TimeMode.NONE,
        nowMs: Long = System.currentTimeMillis(),
        includeLocation: Boolean = true,
    ): String {
        var s = "${displayName(e, lang)}: ${describe(e, lang, includeLocation)}"
        if (time != TimeMode.NONE) {
            val w = formatTime(e.t, lang, time == TimeMode.RELATIVE, nowMs)
            if (w.isNotEmpty()) s += " ($w)"
        }
        return s
    }

    /** The whole board, one line per row, in board order. */
    fun render(entries: List<BoardEntry>, lang: BoardLang, time: TimeMode = TimeMode.NONE, nowMs: Long = System.currentTimeMillis()): List<String> =
        entries.map { line(it, lang, time, nowMs) }

    private val INVALID_TR = mapOf(
        BoardCodeError.NOT_FOUND to "Kod bulunamadı",
        BoardCodeError.UNKNOWN_VERSION to "Bilinmeyen kod sürümü",
        BoardCodeError.MALFORMED to "Bozuk kod",
        BoardCodeError.BAD_CRC to "Kod bozulmuş (sağlama tutmuyor)",
        BoardCodeError.MISSING_FIELD to "Kodda eksik alan var",
        BoardCodeError.BAD_STATE to "Geçersiz durum",
        BoardCodeError.OUT_OF_RANGE to "Geçersiz sayı",
        BoardCodeError.BAD_NEEDS to "Geçersiz ihtiyaç listesi",
        BoardCodeError.BAD_GEOHASH to "Geçersiz konum",
        BoardCodeError.BAD_TIME to "Geçersiz zaman",
        BoardCodeError.BAD_NAME to "Geçersiz isim",
        BoardCodeError.TRUNCATED to "Kod yarım kalmış (mesaj kesilmiş olabilir)",
    )

    private val INVALID_EN = mapOf(
        BoardCodeError.NOT_FOUND to "No code found",
        BoardCodeError.UNKNOWN_VERSION to "Unknown code version",
        BoardCodeError.MALFORMED to "Malformed code",
        BoardCodeError.BAD_CRC to "Code is garbled (checksum mismatch)",
        BoardCodeError.MISSING_FIELD to "Code is missing a field",
        BoardCodeError.BAD_STATE to "Invalid status",
        BoardCodeError.OUT_OF_RANGE to "Invalid number",
        BoardCodeError.BAD_NEEDS to "Invalid needs list",
        BoardCodeError.BAD_GEOHASH to "Invalid location",
        BoardCodeError.BAD_TIME to "Invalid time",
        BoardCodeError.BAD_NAME to "Invalid name",
        BoardCodeError.TRUNCATED to "Code is cut off (the message may be truncated)",
    )

    /** Short user-facing explanation for an invalid code. */
    fun describeInvalid(error: BoardCodeError, lang: BoardLang): String {
        val table = if (lang == BoardLang.TR) INVALID_TR else INVALID_EN
        return table[error] ?: table.getValue(BoardCodeError.MALFORMED)
    }
}
