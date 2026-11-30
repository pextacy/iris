package app.iris.core.board

import java.time.Instant
import java.time.LocalDateTime
import java.time.YearMonth
import java.time.ZoneOffset

/** Time helpers for the board (mirrors packages/core/src/codec/time.ts). All times are UTC. */
object BoardTime {
    private val ISO_RE =
        Regex("^(\\d{4})-(\\d{2})-(\\d{2})T(\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.\\d{1,9})?)?(Z|[+-]\\d{2}:\\d{2})$")

    private fun daysInMonth(year: Int, month: Int): Int =
        if (month in 1..12) YearMonth.of(year, month).lengthOfMonth() else 0

    private fun pad2(n: Int): String = n.toString().padStart(2, '0')

    /** `yyMMddHHmm` is a valid calendar minute in 2000-2099. Caller has checked it is 10 digits. */
    internal fun validTDigits(t: String): Boolean {
        val y = 2000 + t.substring(0, 2).toInt()
        val mo = t.substring(2, 4).toInt()
        val d = t.substring(4, 6).toInt()
        val h = t.substring(6, 8).toInt()
        val mi = t.substring(8, 10).toInt()
        return mo in 1..12 && d >= 1 && d <= daysInMonth(y, mo) && h in 0..23 && mi in 0..59
    }

    /** `yyMMddHHmm` -> `YYYY-MM-DDTHH:mm:00Z`. */
    internal fun tDigitsToIso(t: String): String =
        "20${t.substring(0, 2)}-${t.substring(2, 4)}-${t.substring(4, 6)}T${t.substring(6, 8)}:${t.substring(8, 10)}:00Z"

    /**
     * Epoch millis of an ISO time truncated to the minute (codec precision), or null when unparseable or
     * outside 2000-2099 UTC. Accepts `YYYY-MM-DDTHH:mm[:ss[.fff]](Z|+-HH:MM)`, then falls back to Instant.parse.
     */
    fun epochMinuteMs(iso: String?): Long? {
        if (iso.isNullOrBlank()) return null
        val m = ISO_RE.matchEntire(iso)
        if (m != null) {
            val g = m.groupValues
            val year = g[1].toInt()
            val month = g[2].toInt()
            val day = g[3].toInt()
            val hour = g[4].toInt()
            val minute = g[5].toInt()
            val sec = if (g[6].isEmpty()) 0 else g[6].toInt()
            if (sec > 59 || month !in 1..12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59) return null
            var offsetMin = 0
            val tz = g[7]
            if (tz != "Z") {
                val oh = tz.substring(1, 3).toInt()
                val om = tz.substring(4, 6).toInt()
                if (oh > 23 || om > 59) return null
                offsetMin = (if (tz[0] == '-') -1 else 1) * (oh * 60 + om)
            }
            val local = LocalDateTime.of(year, month, day, hour, minute)
            val ms = local.toEpochSecond(ZoneOffset.UTC) * 1000L - offsetMin * 60_000L
            val utcYear = LocalDateTime.ofEpochSecond(ms / 1000L, 0, ZoneOffset.UTC).year
            return if (utcYear in 2000..2099) ms else null
        }
        return try {
            val ms = Instant.parse(iso).toEpochMilli()
            Math.floorDiv(ms, 60_000L) * 60_000L
        } catch (_: Throwable) {
            null
        }
    }

    /** Epoch millis -> `YYYY-MM-DDTHH:mm:ssZ` (UTC, the form the Firestore rules accept). */
    fun isoSeconds(epochMs: Long): String {
        val d = LocalDateTime.ofEpochSecond(Math.floorDiv(epochMs, 1000L), 0, ZoneOffset.UTC)
        return "${d.year}-${pad2(d.monthValue)}-${pad2(d.dayOfMonth)}T${pad2(d.hour)}:${pad2(d.minute)}:${pad2(d.second)}Z"
    }

    /** "2026-11-18 16:05 UTC" or "" when unparseable. */
    fun formatUtc(iso: String?): String {
        val ms = epochMinuteMs(iso) ?: return ""
        val d = LocalDateTime.ofEpochSecond(ms / 1000L, 0, ZoneOffset.UTC)
        return "${d.year}-${pad2(d.monthValue)}-${pad2(d.dayOfMonth)} ${pad2(d.hour)}:${pad2(d.minute)} UTC"
    }
}
