package app.iris.core.codec

private fun fail(error: CodecError, message: String): DecodeResult.Err = DecodeResult.Err(error, message)

private fun isAsciiAlnum(c: Char?): Boolean =
    c != null && (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9')

private fun isAsciiDigit(c: Char?): Boolean = c != null && c in '0'..'9'

private fun isB32(c: Char?): Boolean = c != null && (c in 'A'..'Z' || c in 'a'..'z' || c in '2'..'7')

private val SEPARATOR_RE = Regex("[ \\t\\r\\n\\u00A0]*\\|[ \\t\\r\\n\\u00A0]*")

/** Decoder step 1: whitespace runs (space, tab, CR, LF, NBSP) touching a `|` are removed. */
fun normalizeSeparators(text: String): String = SEPARATOR_RE.replace(text, "|")

private class Candidate(
    val version: String,
    /** Text between the version digits and `|C` (empty or starting with `|`). */
    val body: String,
    val crc: String,
)

/** Decoder step 2: find all code candidates in normalised text, left to right. */
private fun findCandidates(s: String): List<Candidate> {
    val out = mutableListOf<Candidate>()
    val n = s.length
    for (i in 0 until n) {
        if (s[i] != 'I' && s[i] != 'i') continue
        if (i > 0 && isAsciiAlnum(s[i - 1])) continue
        var k = i + 1
        while (k < n && k - (i + 1) < 3 && isAsciiDigit(s[k])) k++
        if (k == i + 1 || s.getOrNull(k) != '|') continue
        for (j in k until n) {
            val c = s[j]
            if (c == '\n' || c == '\r') break
            if (c == '|' &&
                (s.getOrNull(j + 1) == 'C' || s.getOrNull(j + 1) == 'c') &&
                isB32(s.getOrNull(j + 2)) &&
                isB32(s.getOrNull(j + 3)) &&
                !isAsciiAlnum(s.getOrNull(j + 4))
            ) {
                out += Candidate(version = s.substring(i + 1, k), body = s.substring(k, j), crc = s.substring(j + 2, j + 4))
                break
            }
        }
    }
    return out
}

/** `^[A-Za-z0-9.-](?:[A-Za-z0-9 .-]{0,10}[A-Za-z0-9.-])?$` */
private fun isValidNameField(v: String): Boolean {
    if (v.isEmpty() || v.length > NAME_MAX) return false
    if (!v.all { isNameChar(it) }) return false
    if (v.first() == ' ' || v.last() == ' ') return false
    return true
}

private fun isPrintableAscii(s: String): Boolean = s.all { it.code in 0x20..0x7E }

private fun decodeCandidate(c: Candidate): DecodeResult {
    if (c.version != "1") return fail(CodecError.UNKNOWN_VERSION, "unsupported codec version I${c.version}")
    val prefix = "I${c.version}${c.body}"
    if (!isPrintableAscii(prefix)) return fail(CodecError.MALFORMED, "non-ASCII character inside code")
    if (crcChars(prefix) != asciiUpper(c.crc)) return fail(CodecError.BAD_CRC, "checksum mismatch")

    val parts: List<String> = if (c.body.isEmpty()) emptyList() else c.body.substring(1).split('|')
    if (parts.isEmpty()) return fail(CodecError.MISSING_FIELD, "state is missing")
    val stateRaw = parts[0]
    val stateLetter = asciiUpper(stateRaw)
    val state = if (stateRaw.length == 1) StatusState.fromLetter(stateLetter) else null
    if (state == null) return fail(CodecError.BAD_STATE, "bad state \"$stateRaw\"")

    var people: Int? = null
    var injured: Int? = null
    var building: Int? = null
    var needs: List<Need> = emptyList()
    var geohash: String? = null
    var t: String? = null
    var name: String? = null
    var last = -1

    for (part in parts.drop(1)) {
        if (part.isEmpty()) return fail(CodecError.MALFORMED, "empty field")
        val tag = asciiUpper(part.substring(0, 1))[0]
        val idx = FIELD_ORDER.indexOf(tag)
        if (idx < 0) return fail(CodecError.MALFORMED, "unknown field tag \"${part[0]}\"")
        if (idx <= last) return fail(CodecError.MALFORMED, "field $tag out of order or repeated")
        last = idx
        val v = part.substring(1)
        when (tag) {
            'P', 'J' -> {
                if (v.length != 1 || !isAsciiDigit(v[0])) return fail(CodecError.OUT_OF_RANGE, "$tag must be 0-9")
                if (tag == 'P') people = v[0] - '0' else injured = v[0] - '0'
            }
            'B' -> {
                if (v.length != 1 || v[0] !in '0'..'3') return fail(CodecError.OUT_OF_RANGE, "B must be 0-3")
                building = v[0] - '0'
            }
            'N' -> {
                val letters = asciiUpper(v)
                if (letters.isEmpty()) return fail(CodecError.BAD_NEEDS, "empty needs")
                val seen = mutableSetOf<Need>()
                for (l in letters) {
                    val need = Need.fromLetter(l.toString())
                    if (need == null || need in seen) return fail(CodecError.BAD_NEEDS, "bad or repeated need \"$l\"")
                    seen += need
                }
                needs = Need.canonical(seen)
            }
            'G' -> {
                val g = asciiLower(v)
                if (g.length != GEOHASH_PRECISION || g.any { GEOHASH_ALPHABET.indexOf(it) < 0 }) {
                    return fail(CodecError.BAD_GEOHASH, "G must be 7 geohash chars")
                }
                geohash = g
            }
            'T' -> {
                val m = parseT(v) ?: return fail(CodecError.BAD_TIME, "T must be a valid yyMMddHHmm UTC time")
                t = toIso(m)
            }
            'U' -> {
                if (!isValidNameField(v) || v.contains("  ")) {
                    return fail(CodecError.BAD_NAME, "U must be 1-12 chars of [A-Za-z0-9 .-]")
                }
                name = v
            }
        }
    }
    val time = t ?: return fail(CodecError.MISSING_FIELD, "T is required")

    val fields = StatusFields(
        state = state,
        people = people,
        injured = injured,
        building = building,
        needs = needs,
        geohash = geohash,
        t = time,
        name = name,
    )
    return when (val enc = encodeStatus(fields)) {
        is EncodeResult.Ok -> DecodeResult.Ok(fields, enc.code)
        is EncodeResult.Err -> fail(enc.error, enc.message) // unreachable for valid fields
    }
}

/**
 * Decode the first valid status code found in [text] (may be a whole SMS with other words around it,
 * lowercase, or with whitespace/newlines around `|`). If candidates exist but none is valid, returns the
 * error of the leftmost candidate. If no candidate exists, returns NOT_FOUND. Never throws.
 */
fun decodeStatus(text: String): DecodeResult {
    var first: DecodeResult? = null
    for (c in findCandidates(normalizeSeparators(text))) {
        val r = decodeCandidate(c)
        if (r is DecodeResult.Ok) return r
        if (first == null) first = r
    }
    return first ?: fail(CodecError.NOT_FOUND, "no status code found")
}

/** Decode every valid status code in [text], left to right (invalid candidates are skipped). */
fun decodeAll(text: String): List<DecodeResult.Ok> =
    findCandidates(normalizeSeparators(text)).mapNotNull { decodeCandidate(it) as? DecodeResult.Ok }
