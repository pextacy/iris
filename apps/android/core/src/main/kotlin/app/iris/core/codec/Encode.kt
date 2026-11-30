package app.iris.core.codec

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

private class EncodeError(val code: CodecError, val field: String, message: String) : Exception(message)

/**
 * Append `|C<crc2>` to a prefix. Low-level: does not validate the prefix.
 * Exposed so tooling can build deliberately invalid-but-CRC-correct codes.
 */
fun withCrc(prefix: String): String = "$prefix|C${crcChars(prefix)}"

/**
 * Encode typed status fields into the one-SMS code.
 * Field order: I1 | state | P | J | B | N | G | T | U | C. Optional fields are omitted when null/empty
 * (needs empty -> no N field; name folding to "" -> no U field). Needs are deduped and canonicalised.
 * Never throws; returns [EncodeResult.Err] instead.
 */
fun encodeStatus(fields: StatusFields): EncodeResult = encodeRaw(
    mapOf(
        "state" to fields.state.letter,
        "people" to fields.people,
        "injured" to fields.injured,
        "building" to fields.building,
        "needs" to fields.needs.map { it.letter },
        "geohash" to fields.geohash,
        "t" to fields.t,
        "name" to fields.name,
    ),
)

/**
 * Encode untyped JSON input with exactly the TS reference semantics (`encodeStatus` in
 * packages/core/src/codec/encode.ts): numbers must be JSON numbers (a quoted "2" is OUT_OF_RANGE),
 * state must be an uppercase string, etc. Used to replay spec/codec/golden.json `encode` vectors.
 * Never throws.
 */
fun encodeStatusJson(input: JsonElement?): EncodeResult {
    if (input !is JsonObject) return EncodeResult.Err(CodecError.MALFORMED, "code", "fields must be an object")
    return encodeRaw(input.mapValues { (_, v) -> jsonToRaw(v) })
}

/**
 * JSON -> JS-like plain values: null, String, Boolean, Double (all numbers), List, Map.
 * A number literal that is not a valid number maps to [Double.NaN] (fails integer checks).
 */
internal fun jsonToRaw(e: JsonElement?): Any? = when (e) {
    null, JsonNull -> null
    is JsonPrimitive -> when {
        e.isString -> e.content
        e.content == "true" -> true
        e.content == "false" -> false
        else -> e.content.toDoubleOrNull() ?: Double.NaN
    }
    is JsonArray -> e.map { jsonToRaw(it) }
    is JsonObject -> e.mapValues { (_, v) -> jsonToRaw(v) }
}

/** JS `Number.isInteger` for a plain value; returns the integer or null. */
private fun integerOrNull(v: Any?): Long? {
    val d = when (v) {
        is Int -> return v.toLong()
        is Long -> return v
        is Short -> return v.toLong()
        is Byte -> return v.toLong()
        is Double -> v
        is Float -> v.toDouble()
        else -> return null
    }
    if (!d.isFinite() || d != Math.floor(d)) return null
    return if (d >= Long.MIN_VALUE.toDouble() && d <= Long.MAX_VALUE.toDouble()) d.toLong() else null
}

private fun digit(v: Any?, max: Int, field: String): String? {
    if (v == null) return null
    val n = integerOrNull(v)
    if (n == null || n < 0 || n > max) {
        throw EncodeError(CodecError.OUT_OF_RANGE, field, "$field must be an integer 0-$max")
    }
    return n.toString()
}

/** Canonicalise needs: dedupe, sort into W F M X C E order. Throws BAD_NEEDS on unknown letters. */
private fun canonicalNeedsRaw(needs: Any?): List<String> {
    if (needs == null) return emptyList()
    if (needs !is List<*>) throw EncodeError(CodecError.BAD_NEEDS, "needs", "needs must be an array")
    for (n in needs) {
        if (n !is String || n !in NEEDS_ORDER) {
            throw EncodeError(CodecError.BAD_NEEDS, "needs", "unknown need $n")
        }
    }
    val present = needs.filterIsInstance<String>().toSet()
    return NEEDS_ORDER.filter { it in present }
}

/** Canonicalise typed needs (dedupe + W F M X C E order). */
fun canonicalNeeds(needs: Collection<Need>): List<Need> = Need.canonical(needs)

/** Core encoder over JS-like plain values (see [jsonToRaw]). Missing key == null. */
internal fun encodeRaw(f: Map<String, Any?>): EncodeResult {
    try {
        val parts = mutableListOf("I$CODEC_VERSION")

        val state = f["state"]
        if (state !is String || state !in STATES) {
            throw EncodeError(CodecError.BAD_STATE, "state", "state must be one of S H T I U")
        }
        parts += state

        digit(f["people"], 9, "people")?.let { parts += "P$it" }
        digit(f["injured"], 9, "injured")?.let { parts += "J$it" }
        digit(f["building"], 3, "building")?.let { parts += "B$it" }

        val needs = canonicalNeedsRaw(f["needs"])
        if (needs.isNotEmpty()) parts += "N" + needs.joinToString("")

        val g = f["geohash"]
        if (g != null && g != "") {
            if (g !is String || g.length < GEOHASH_PRECISION || !isGeohash(g)) {
                throw EncodeError(CodecError.BAD_GEOHASH, "geohash", "geohash must be >= 7 geohash chars")
            }
            parts += "G" + g.lowercase().take(GEOHASH_PRECISION)
        }

        val t = f["t"]
        if (t == null || t == "") throw EncodeError(CodecError.MISSING_FIELD, "t", "t is required")
        if (t !is String) throw EncodeError(CodecError.BAD_TIME, "t", "t must be an ISO string")
        val minute = parseIsoToUtcMinute(t)
            ?: throw EncodeError(CodecError.BAD_TIME, "t", "t must be ISO 8601 with Z or offset, 2000-2099 UTC")
        parts += "T" + formatT(minute)

        val rawName = f["name"]
        if (rawName != null) {
            if (rawName !is String) throw EncodeError(CodecError.BAD_NAME, "name", "name must be a string")
            val name = foldName(rawName)
            if (name != "") parts += "U$name"
        }

        return EncodeResult.Ok(withCrc(parts.joinToString("|")))
    } catch (e: EncodeError) {
        return EncodeResult.Err(e.code, e.field, e.message ?: e.code.name)
    }
}
