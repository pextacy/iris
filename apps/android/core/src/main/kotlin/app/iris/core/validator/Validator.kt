package app.iris.core.validator

import app.iris.core.codec.GEOHASH_PRECISION
import app.iris.core.codec.Need
import app.iris.core.codec.StatusFields
import app.iris.core.codec.StatusState
import app.iris.core.codec.foldName
import app.iris.core.codec.isGeohash
import app.iris.core.codec.parseIsoToUtcMinute
import app.iris.core.codec.toIso
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * One validation problem.
 * @property field field path, e.g. "people", "needs[2]", "t" ("" for the whole value)
 * @property code machine code aligned with codec error names (OUT_OF_RANGE, BAD_STATE, ...)
 */
data class ValidationError(val field: String, val code: String, val message: String)

/**
 * @property fields present when [ok]: normalised fields ready for encodeStatus
 *   (needs canonical, name folded, t as UTC minute ISO `YYYY-MM-DDTHH:mm:00Z`)
 */
data class ValidationResult(val ok: Boolean, val fields: StatusFields?, val errors: List<ValidationError>)

/** JS `String.prototype.trim` / `\s` whitespace set (differs from Kotlin's isWhitespace, e.g. U+FEFF). */
internal fun isJsWhitespace(c: Char): Boolean = when (c) {
    '\t', '\n', '\u000B', '\u000C', '\r', ' ', '\u00A0', '\u1680', '\u2028', '\u2029',
    '\u202F', '\u205F', '\u3000', '\uFEFF' -> true
    else -> c in '\u2000'..'\u200A'
}

internal fun jsTrim(s: String): String = s.trim { isJsWhitespace(it) }

private fun isAbsent(e: JsonElement?): Boolean = e == null || e is JsonNull

/** Present-but-invalid integer marker. */
private const val NOT_INT = Long.MIN_VALUE

/**
 * Accept a JSON integer, or a string holding only 1-3 decimal digits (small models sometimes quote numbers).
 * Returns null when absent (missing, null, "", "null"), [NOT_INT] when present but not an integer.
 */
private fun toInt(e: JsonElement?): Long? {
    if (isAbsent(e)) return null
    if (e !is JsonPrimitive) return NOT_INT
    if (e.isString) {
        val s = jsTrim(e.content)
        if (s.isEmpty() || s.equals("null", ignoreCase = true)) return null
        return if (s.length in 1..3 && s.all { it in '0'..'9' }) s.toLong() else NOT_INT
    }
    if (e.content == "true" || e.content == "false") return NOT_INT
    val d = e.content.toDoubleOrNull() ?: return NOT_INT
    if (!d.isFinite() || d != Math.floor(d)) return NOT_INT
    // Large integral values are simply out of range; clamp into Long range without wrapping.
    return when {
        d > 1e15 -> 1_000_000_000_000_000L
        d < -1e15 -> -1_000_000_000_000_000L
        else -> d.toLong()
    }
}

private fun safeJson(e: JsonElement?): String {
    val s = e?.toString() ?: "undefined"
    return if (s.length > 40) s.take(40) + "..." else s
}

/** Iterate a string by Unicode code points (JS `Array.from(str)`). */
private fun codePoints(s: String): List<String> {
    val out = mutableListOf<String>()
    var i = 0
    while (i < s.length) {
        val cp = s.codePointAt(i)
        val n = Character.charCount(cp)
        out += s.substring(i, i + n)
        i += n
    }
    return out
}

/**
 * Validate untrusted input (typically model JSON output for spec/prompts/status_extract.json) into
 * [StatusFields]. Port of validateStatusFields in packages/core/src/validator.ts.
 *
 * Rules: state in S H T I U; people/injured integer 0-9 or null; building integer 0-3 or null;
 * needs array of W F M X C E (deduped, canonical order); geohash only if provided by the app (never from
 * the model); t ISO 8601 (defaults to [now] when missing); name folded with foldName (max 12).
 * Unknown keys are ignored. All errors are collected (not first-wins). Never throws.
 *
 * Leniency (model output only, never widens ranges): state and need letters are trimmed and
 * case-insensitive; integers may arrive as digit strings; needs may be a single string such as "WF".
 * Out-of-range values are rejected (never clamped). Any `geohash` key in [raw] is ignored.
 *
 * @param raw untrusted, already JSON-parsed value
 * @param now ISO time used when `t` is missing (composer passes the send time)
 * @param geohash app-provided geohash (>= 7 geohash chars; stored lowercase, first 7 chars)
 */
fun validateStatusFields(raw: JsonElement?, now: String? = null, geohash: String? = null): ValidationResult {
    val errors = mutableListOf<ValidationError>()
    fun err(field: String, code: String, message: String) {
        errors += ValidationError(field, code, message)
    }

    try {
        if (raw !is JsonObject) {
            return ValidationResult(false, null, listOf(ValidationError("", "MALFORMED", "status must be a JSON object")))
        }
        val r = raw

        // state
        var state: StatusState? = null
        val rs = r["state"]
        if (isAbsent(rs)) {
            err("state", "MISSING_FIELD", "state is required")
        } else if (rs !is JsonPrimitive || !rs.isString) {
            err("state", "BAD_STATE", "state must be one of S H T I U")
        } else {
            state = StatusState.fromLetter(jsTrim(rs.content).uppercase())
            if (state == null) err("state", "BAD_STATE", "state must be one of S H T I U")
        }

        // people / injured / building
        fun intField(key: String, max: Int): Int? {
            val n = toInt(r[key]) ?: return null
            if (n == NOT_INT || n < 0 || n > max) {
                err(key, "OUT_OF_RANGE", "$key must be an integer 0-$max or null")
                return null
            }
            return n.toInt()
        }
        val people = intField("people", 9)
        val injured = intField("injured", 9)
        val building = intField("building", 3)

        // needs
        var needs: List<Need> = emptyList()
        val rn = r["needs"]
        if (!isAbsent(rn)) {
            val list: List<JsonElement>? = when {
                rn is JsonArray -> rn
                rn is JsonPrimitive && rn.isString -> {
                    val stripped = buildString { for (ch in rn.content) if (ch != ',' && !isJsWhitespace(ch)) append(ch) }
                    codePoints(stripped).map { JsonPrimitive(it) }
                }
                else -> null
            }
            if (list == null) {
                err("needs", "BAD_NEEDS", "needs must be an array of W F M X C E")
            } else {
                val seen = mutableSetOf<Need>()
                list.forEachIndexed { i, n ->
                    val letter = if (n is JsonPrimitive && n.isString) jsTrim(n.content).uppercase() else null
                    val need = letter?.let { Need.fromLetter(it) }
                    if (need != null) seen += need
                    else err("needs[$i]", "BAD_NEEDS", "unknown need ${safeJson(n)}")
                }
                needs = Need.canonical(seen)
            }
        }

        // geohash: app-provided only
        var gh: String? = null
        if (geohash != null && geohash != "") {
            if (geohash.length >= GEOHASH_PRECISION && isGeohash(geohash)) {
                gh = geohash.lowercase().take(GEOHASH_PRECISION)
            } else {
                err("geohash", "BAD_GEOHASH", "geohash must be at least 7 geohash characters")
            }
        }

        // t
        var t: String? = null
        val rt = r["t"]
        val rawTPresent = !isAbsent(rt) && !(rt is JsonPrimitive && rt.isString && rt.content == "")
        if (rawTPresent) {
            val m = if (rt is JsonPrimitive && rt.isString) parseIsoToUtcMinute(jsTrim(rt.content)) else null
            if (m != null) t = toIso(m)
            else err("t", "BAD_TIME", "t must be ISO 8601 with Z or an offset, years 2000-2099 UTC")
        } else if (now != null && now != "") {
            val m = parseIsoToUtcMinute(now)
            if (m != null) t = toIso(m)
            else err("t", "BAD_TIME", "now must be ISO 8601 with Z or an offset, years 2000-2099 UTC")
        } else {
            err("t", "MISSING_FIELD", "t is required")
        }

        // name
        var name: String? = null
        val rname = r["name"]
        if (!isAbsent(rname)) {
            if (rname !is JsonPrimitive || !rname.isString) {
                err("name", "BAD_NAME", "name must be a string or null")
            } else {
                val folded = foldName(rname.content)
                if (folded != "") name = folded
            }
        }

        val st = state
        val time = t
        if (errors.isNotEmpty() || st == null || time == null) return ValidationResult(false, null, errors.toList())

        val fields = StatusFields(
            state = st,
            people = people,
            injured = injured,
            building = building,
            needs = needs,
            geohash = gh,
            t = time,
            name = name,
        )
        return ValidationResult(true, fields, emptyList())
    } catch (e: Exception) {
        return ValidationResult(false, null, errors + ValidationError("", "MALFORMED", "validation failed: $e"))
    }
}

/**
 * Convenience for model output text: [parseModelJson] then [validateStatusFields].
 * A parse failure yields a single MALFORMED error. Never throws.
 */
fun validateStatusText(text: String?, now: String? = null, geohash: String? = null): ValidationResult =
    when (val p = parseModelJson(text)) {
        is ParseJsonResult.Ok -> validateStatusFields(p.value, now, geohash)
        is ParseJsonResult.Err -> ValidationResult(false, null, listOf(ValidationError("", "MALFORMED", p.error)))
    }
