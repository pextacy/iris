package app.iris.core.board

/**
 * Status-code scanner/decoder used by the family board. Follows spec/codec/schema.json (codec.decoder) exactly:
 * separator normalisation, candidate scan, per-candidate check order, canonical re-encoding.
 *
 * Self-contained so the board module does not depend on the order in which the codec port lands; it must
 * agree with app.iris.core.codec on every golden decode vector (spec/codec/golden.json). Message text is
 * DATA: it is only ever scanned by this deterministic code.
 */
object BoardCodec {
    private const val BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
    private const val GEOHASH = "0123456789bcdefghjkmnpqrstuvwxyz"
    private const val FIELD_ORDER = "PJBNGTU"
    private val SEPARATOR = Regex("[ \\t\\r\\n\\u00A0]*\\|[ \\t\\r\\n\\u00A0]*")
    private val NAME_RE = Regex("^[A-Za-z0-9.-](?:[A-Za-z0-9 .-]{0,10}[A-Za-z0-9.-])?$")
    private val DIGIT1 = Regex("^[0-9]$")
    private val DIGIT_B = Regex("^[0-3]$")
    private val DIGITS10 = Regex("^[0-9]{10}$")

    /** Candidate found by the scan. [start]/[end] are indexes in the normalised text ([end] exclusive). */
    internal data class Candidate(val version: String, val body: String, val crc: String, val start: Int, val end: Int)

    // ---------------------------------------------------------------------------------------------
    // Char helpers (ASCII only, never Unicode-aware)
    // ---------------------------------------------------------------------------------------------

    internal fun isAsciiAlnum(c: Char?): Boolean =
        c != null && (c in 'A'..'Z' || c in 'a'..'z' || c in '0'..'9')

    private fun isDigit(c: Char?): Boolean = c != null && c in '0'..'9'

    private fun isB32(c: Char?): Boolean = c != null && BASE32.indexOf(asciiUpperChar(c)) >= 0

    private fun asciiUpperChar(c: Char): Char = if (c in 'a'..'z') (c - 32) else c

    /** ASCII-only uppercase (a-z -> A-Z), every other char untouched. */
    fun asciiUpper(s: String): String {
        val sb = StringBuilder(s.length)
        for (c in s) sb.append(asciiUpperChar(c))
        return sb.toString()
    }

    // ---------------------------------------------------------------------------------------------
    // CRC
    // ---------------------------------------------------------------------------------------------

    /** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF). Check: "123456789" -> 0x29B1. */
    fun crc16CcittFalse(ascii: String): Int {
        var crc = 0xFFFF
        for (ch in ascii) {
            crc = crc xor ((ch.code and 0xFF) shl 8)
            repeat(8) {
                crc = if (crc and 0x8000 != 0) ((crc shl 1) xor 0x1021) and 0xFFFF else (crc shl 1) and 0xFFFF
            }
        }
        return crc
    }

    /** The 2 CRC chars for a code prefix (everything before `|C`). */
    fun crcChars(prefix: String): String {
        val v = crc16CcittFalse(asciiUpper(prefix)) shr 6
        return "${BASE32[(v shr 5) and 31]}${BASE32[v and 31]}"
    }

    // ---------------------------------------------------------------------------------------------
    // Scan
    // ---------------------------------------------------------------------------------------------

    /** Whitespace runs (space, tab, CR, LF, NBSP) touching a `|` are removed. Nothing else changes. */
    fun normalizeSeparators(text: String): String = SEPARATOR.replace(text, "|")

    /** Index k of the `|` after `I<1-3 digits>` when a candidate may start at [i], else -1. */
    internal fun startAt(s: String, i: Int): Int {
        val c = s[i]
        if (c != 'I' && c != 'i') return -1
        if (i > 0 && isAsciiAlnum(s[i - 1])) return -1
        var k = i + 1
        while (k < s.length && k - (i + 1) < 3 && isDigit(s[k])) k++
        if (k == i + 1 || k >= s.length || s[k] != '|') return -1
        return k
    }

    /** End index j of the terminating `|Cxx` for a candidate whose version `|` is at [k], or -1. */
    internal fun terminatorFrom(s: String, k: Int): Int {
        var j = k
        while (j < s.length) {
            val c = s[j]
            if (c == '\n' || c == '\r') return -1
            if (c == '|') {
                val c1 = s.getOrNull(j + 1)
                if ((c1 == 'C' || c1 == 'c') && isB32(s.getOrNull(j + 2)) && isB32(s.getOrNull(j + 3)) &&
                    !isAsciiAlnum(s.getOrNull(j + 4))
                ) return j
            }
            j++
        }
        return -1
    }

    internal fun findCandidates(s: String): List<Candidate> {
        val out = ArrayList<Candidate>()
        for (i in s.indices) {
            val k = startAt(s, i)
            if (k < 0) continue
            val j = terminatorFrom(s, k)
            if (j < 0) continue
            out.add(Candidate(s.substring(i + 1, k), s.substring(k, j), s.substring(j + 2, j + 4), i, j + 4))
        }
        return out
    }

    // ---------------------------------------------------------------------------------------------
    // Decode
    // ---------------------------------------------------------------------------------------------

    private fun fail(e: BoardCodeError, m: String) = BoardDecodeResult.Err(e, m)

    internal fun decodeCandidate(c: Candidate): BoardDecodeResult {
        if (c.version != "1") return fail(BoardCodeError.UNKNOWN_VERSION, "unsupported codec version I${c.version}")
        val prefix = "I${c.version}${c.body}"
        if (prefix.any { it.code < 0x20 || it.code > 0x7E }) return fail(BoardCodeError.MALFORMED, "non-ASCII character inside code")
        if (crcChars(prefix) != asciiUpper(c.crc)) return fail(BoardCodeError.BAD_CRC, "checksum mismatch")

        val parts = if (c.body.isEmpty()) emptyList() else c.body.substring(1).split('|')
        if (parts.isEmpty()) return fail(BoardCodeError.MISSING_FIELD, "state is missing")
        val stateRaw = parts[0]
        val state = asciiUpper(stateRaw)
        if (stateRaw.length != 1 || state !in BoardStates.ALL) return fail(BoardCodeError.BAD_STATE, "bad state \"$stateRaw\"")

        var people: Int? = null
        var injured: Int? = null
        var building: Int? = null
        var needs = ""
        var geohash: String? = null
        var tDigits: String? = null
        var name: String? = null
        var last = -1

        for (part in parts.drop(1)) {
            if (part.isEmpty()) return fail(BoardCodeError.MALFORMED, "empty field")
            val tag = asciiUpperChar(part[0])
            val idx = FIELD_ORDER.indexOf(tag)
            if (idx < 0) return fail(BoardCodeError.MALFORMED, "unknown field tag \"${part[0]}\"")
            if (idx <= last) return fail(BoardCodeError.MALFORMED, "field $tag out of order or repeated")
            last = idx
            val v = part.substring(1)
            when (tag) {
                'P', 'J' -> {
                    if (!DIGIT1.matches(v)) return fail(BoardCodeError.OUT_OF_RANGE, "$tag must be 0-9")
                    if (tag == 'P') people = v.toInt() else injured = v.toInt()
                }
                'B' -> {
                    if (!DIGIT_B.matches(v)) return fail(BoardCodeError.OUT_OF_RANGE, "B must be 0-3")
                    building = v.toInt()
                }
                'N' -> {
                    val letters = asciiUpper(v)
                    if (letters.isEmpty()) return fail(BoardCodeError.BAD_NEEDS, "empty needs")
                    val seen = HashSet<Char>()
                    for (l in letters) {
                        if (NEEDS_ORDER.indexOf(l) < 0 || !seen.add(l)) return fail(BoardCodeError.BAD_NEEDS, "bad or repeated need \"$l\"")
                    }
                    needs = NEEDS_ORDER.filter { it in seen }
                }
                'G' -> {
                    val g = v.lowercase()
                    if (g.length != 7 || g.any { GEOHASH.indexOf(it) < 0 }) return fail(BoardCodeError.BAD_GEOHASH, "G must be 7 geohash chars")
                    geohash = g
                }
                'T' -> {
                    if (!DIGITS10.matches(v) || !BoardTime.validTDigits(v)) return fail(BoardCodeError.BAD_TIME, "T must be a valid yyMMddHHmm UTC time")
                    tDigits = v
                }
                'U' -> {
                    if (!NAME_RE.matches(v) || v.contains("  ")) return fail(BoardCodeError.BAD_NAME, "U must be 1-12 chars of [A-Za-z0-9 .-]")
                    name = v
                }
            }
        }
        val t = tDigits ?: return fail(BoardCodeError.MISSING_FIELD, "T is required")

        val fields = DecodedStatus(
            state = state,
            people = people,
            injured = injured,
            building = building,
            needs = needs,
            geohash = geohash,
            t = BoardTime.tDigitsToIso(t),
            name = name,
        )
        return BoardDecodeResult.Ok(DecodedCode(canonicalCode(fields, t), fields))
    }

    /** Canonical re-encoding: uppercase tags/state/needs, lowercase geohash, name as received, fresh CRC. */
    private fun canonicalCode(f: DecodedStatus, tDigits: String): String {
        val parts = ArrayList<String>(9)
        parts.add("I1")
        parts.add(f.state)
        f.people?.let { parts.add("P$it") }
        f.injured?.let { parts.add("J$it") }
        f.building?.let { parts.add("B$it") }
        if (f.needs.isNotEmpty()) parts.add("N${f.needs}")
        f.geohash?.let { parts.add("G$it") }
        parts.add("T$tDigits")
        f.name?.let { parts.add("U$it") }
        val prefix = parts.joinToString("|")
        return "$prefix|C${crcChars(prefix)}"
    }

    /**
     * First valid code in [text]. If candidates exist but none is valid, the error of the leftmost one;
     * no candidate -> NOT_FOUND.
     */
    fun decodeFirst(text: String): BoardDecodeResult {
        var first: BoardDecodeResult? = null
        for (c in findCandidates(normalizeSeparators(text))) {
            val r = decodeCandidate(c)
            if (r is BoardDecodeResult.Ok) return r
            if (first == null) first = r
        }
        return first ?: fail(BoardCodeError.NOT_FOUND, "no status code found")
    }

    /** Every valid code in [text], left to right (invalid candidates skipped). */
    fun decodeAll(text: String): List<DecodedCode> =
        findCandidates(normalizeSeparators(text)).mapNotNull { (decodeCandidate(it) as? BoardDecodeResult.Ok)?.decoded }
}
