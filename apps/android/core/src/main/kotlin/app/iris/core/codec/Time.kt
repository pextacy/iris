package app.iris.core.codec

/** Time helpers for the `T` field (yyMMddHHmm, UTC, years 2000-2099). Pure arithmetic, no java.time. */

/** A UTC calendar minute. */
data class UtcMinute(val year: Int, val month: Int, val day: Int, val hour: Int, val minute: Int)

private fun pad2(n: Int): String = n.toString().padStart(2, '0')

private fun isLeap(y: Int): Boolean = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0

fun daysInMonth(year: Int, month: Int): Int = when (month) {
    1, 3, 5, 7, 8, 10, 12 -> 31
    4, 6, 9, 11 -> 30
    2 -> if (isLeap(year)) 29 else 28
    else -> 0
}

private fun validMinute(m: UtcMinute): Boolean =
    m.year in 2000..2099 &&
        m.month in 1..12 &&
        m.day >= 1 && m.day <= daysInMonth(m.year, m.month) &&
        m.hour in 0..23 &&
        m.minute in 0..59

/** Days since 1970-01-01 for a proleptic Gregorian date (H. Hinnant's days_from_civil). */
private fun daysFromCivil(year: Long, month: Int, day: Int): Long {
    val y = if (month <= 2) year - 1 else year
    val era = Math.floorDiv(y, 400L)
    val yoe = y - era * 400
    val mp = (month + 9) % 12
    val doy = (153 * mp + 2) / 5 + day - 1
    val doe = yoe * 365 + yoe / 4 - yoe / 100 + doy
    return era * 146097 + doe - 719468
}

/** Inverse of [daysFromCivil]: returns (year, month, day). */
private fun civilFromDays(days: Long): Triple<Long, Int, Int> {
    val z = days + 719468
    val era = Math.floorDiv(z, 146097L)
    val doe = z - era * 146097
    val yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365
    val doy = doe - (365 * yoe + yoe / 4 - yoe / 100)
    val mp = (5 * doy + 2) / 153
    val d = (doy - (153 * mp + 2) / 5 + 1).toInt()
    val m = (if (mp < 10) mp + 3 else mp - 9).toInt()
    val y = yoe + era * 400 + (if (m <= 2) 1 else 0)
    return Triple(y, m, d)
}

private fun utcMinuteFromEpochMinutes(epochMinutes: Long): UtcMinute {
    val days = Math.floorDiv(epochMinutes, 1440L)
    val minOfDay = Math.floorMod(epochMinutes, 1440L).toInt()
    val (y, m, d) = civilFromDays(days)
    // Years outside Int range cannot occur for the 4-digit input years accepted here.
    return UtcMinute(y.toInt(), m, d, minOfDay / 60, minOfDay % 60)
}

private val ISO_RE =
    Regex("^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\\.[0-9]{1,9})?)?(Z|[+-][0-9]{2}:[0-9]{2})$")

/**
 * Parse an ISO 8601 timestamp `YYYY-MM-DDTHH:mm[:ss[.fff]](Z|±HH:MM)` into a UTC minute (seconds and
 * fractions truncated). Returns null when malformed or outside 2000-2099 after conversion to UTC.
 *
 * Fidelity note: the TS reference converts with JS `Date.UTC`, which maps years 0-99 to 1900-1999.
 * That quirk is reproduced here so every platform agrees on every input (it only matters for
 * absurd inputs such as `0099-12-31T23:59-23:59`).
 */
fun parseIsoToUtcMinute(iso: String): UtcMinute? {
    val m = ISO_RE.matchEntire(iso) ?: return null
    val g = m.groupValues
    val year = g[1].toInt()
    val month = g[2].toInt()
    val day = g[3].toInt()
    val hour = g[4].toInt()
    val minute = g[5].toInt()
    val sec = if (g[6].isEmpty()) 0 else g[6].toInt()
    if (sec > 59) return null
    if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null
    if (hour > 23 || minute > 59) return null
    var offsetMin = 0
    val tz = g[7]
    if (tz != "Z") {
        val oh = tz.substring(1, 3).toInt()
        val om = tz.substring(4, 6).toInt()
        if (oh > 23 || om > 59) return null
        offsetMin = (if (tz[0] == '-') -1 else 1) * (oh * 60 + om)
    }
    val jsYear = if (year in 0..99) year + 1900 else year
    val epochMinutes = daysFromCivil(jsYear.toLong(), month, day) * 1440L + hour * 60L + minute - offsetMin
    val utc = utcMinuteFromEpochMinutes(epochMinutes)
    return if (validMinute(utc)) utc else null
}

/** UTC minute -> `yyMMddHHmm`. */
fun formatT(m: UtcMinute): String =
    pad2(m.year % 100) + pad2(m.month) + pad2(m.day) + pad2(m.hour) + pad2(m.minute)

/** `yyMMddHHmm` -> UTC minute, or null when not 10 ASCII digits or not a valid calendar minute. */
fun parseT(t: String): UtcMinute? {
    if (t.length != 10 || t.any { it !in '0'..'9' }) return null
    val m = UtcMinute(
        year = 2000 + t.substring(0, 2).toInt(),
        month = t.substring(2, 4).toInt(),
        day = t.substring(4, 6).toInt(),
        hour = t.substring(6, 8).toInt(),
        minute = t.substring(8, 10).toInt(),
    )
    return if (validMinute(m)) m else null
}

/** UTC minute -> `YYYY-MM-DDTHH:mm:00Z`. */
fun toIso(m: UtcMinute): String = "${m.year}-${pad2(m.month)}-${pad2(m.day)}T${pad2(m.hour)}:${pad2(m.minute)}:00Z"

/** Epoch milliseconds -> `YYYY-MM-DDTHH:mm:00Z` (UTC, seconds truncated). Convenience for composers. */
fun isoMinuteFromEpochMillis(epochMillis: Long): String =
    toIso(utcMinuteFromEpochMinutes(Math.floorDiv(epochMillis, 60_000L)))
