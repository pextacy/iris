package app.iris.core.codec

/**
 * ASCII folding table. Mirrors spec/codec/schema.json#/codec/folding/table exactly (112 entries).
 * Keys are Unicode code points; values are ASCII strings (1-3 chars).
 */
val FOLD_TABLE: Map<Int, String> = mapOf(
    // Turkish
    0x00E7 to "c", 0x00C7 to "C", 0x011F to "g", 0x011E to "G", 0x0131 to "i", 0x0130 to "I",
    0x00F6 to "o", 0x00D6 to "O", 0x015F to "s", 0x015E to "S", 0x00FC to "u", 0x00DC to "U",
    0x00E2 to "a", 0x00C2 to "A", 0x00EE to "i", 0x00CE to "I", 0x00FB to "u", 0x00DB to "U",
    // Kurdish / Azerbaijani
    0x00EA to "e", 0x00CA to "E", 0x0259 to "e", 0x018F to "E",
    // Common Latin
    0x00E0 to "a", 0x00E1 to "a", 0x00E4 to "a", 0x00E3 to "a", 0x00E5 to "a", 0x0101 to "a",
    0x00C0 to "A", 0x00C1 to "A", 0x00C4 to "A", 0x00C3 to "A", 0x00C5 to "A", 0x0100 to "A",
    0x00E8 to "e", 0x00E9 to "e", 0x00EB to "e", 0x0113 to "e",
    0x00C8 to "E", 0x00C9 to "E", 0x00CB to "E", 0x0112 to "E",
    0x00EC to "i", 0x00ED to "i", 0x00EF to "i", 0x012B to "i",
    0x00CC to "I", 0x00CD to "I", 0x00CF to "I", 0x012A to "I",
    0x00F2 to "o", 0x00F3 to "o", 0x00F4 to "o", 0x00F5 to "o", 0x00F8 to "o", 0x014D to "o",
    0x00D2 to "O", 0x00D3 to "O", 0x00D4 to "O", 0x00D5 to "O", 0x00D8 to "O", 0x014C to "O",
    0x00F9 to "u", 0x00FA to "u", 0x016B to "u", 0x00D9 to "U", 0x00DA to "U", 0x016A to "U",
    0x00F1 to "n", 0x00D1 to "N", 0x00FD to "y", 0x00FF to "y", 0x00DD to "Y",
    0x00DF to "ss", 0x00E6 to "ae", 0x00C6 to "AE", 0x0153 to "oe", 0x0152 to "OE", 0x0142 to "l", 0x0141 to "L",
    0x015B to "s", 0x015A to "S", 0x017A to "z", 0x0179 to "Z", 0x017C to "z", 0x017B to "Z",
    0x0107 to "c", 0x0106 to "C", 0x0144 to "n", 0x0143 to "N",
    0x010D to "c", 0x010C to "C", 0x0161 to "s", 0x0160 to "S", 0x017E to "z", 0x017D to "Z",
    // Punctuation / spaces
    0x00A0 to " ", 0x2007 to " ", 0x202F to " ", 0x0009 to " ",
    0x2018 to "'", 0x2019 to "'", 0x201A to "'", 0x2032 to "'",
    0x201C to "\"", 0x201D to "\"", 0x201E to "\"",
    0x2013 to "-", 0x2014 to "-", 0x2212 to "-",
    0x2026 to "...", 0x00B7 to ".",
)

/**
 * Fold arbitrary text to SMS-safe ASCII.
 * Iterates Unicode code points (not UTF-16 units). Table hit -> replacement; else kept if 0x20-0x7E
 * or LF (0x0A); everything else (CR, other controls, combining marks, emoji, lone surrogates) is dropped.
 * No Unicode normalisation is applied.
 */
fun foldAscii(text: String): String {
    val sb = StringBuilder(text.length)
    var i = 0
    while (i < text.length) {
        val cp = text.codePointAt(i)
        i += Character.charCount(cp)
        val mapped = FOLD_TABLE[cp]
        if (mapped != null) {
            sb.append(mapped)
        } else if ((cp in 0x20..0x7E) || cp == 0x0A) {
            sb.append(cp.toChar())
        }
    }
    return sb.toString()
}

/** True if [ch] is allowed in the `U` (name) field: [A-Za-z0-9 .-]. */
fun isNameChar(ch: Char): Boolean =
    ch in 'A'..'Z' || ch in 'a'..'z' || ch in '0'..'9' || ch == ' ' || ch == '.' || ch == '-'

private val MULTI_SPACE = Regex(" {2,}")

/**
 * Fold a display name into the `U` field value.
 * 1. foldAscii  2. LF -> space  3. drop chars outside [A-Za-z0-9 .-]
 * 4. collapse runs of spaces to one, trim  5. first 12 chars  6. remove trailing spaces.
 * Returns "" when nothing remains (field is then omitted).
 */
fun foldName(raw: String): String {
    val folded = foldAscii(raw).replace('\n', ' ')
    val kept = StringBuilder(folded.length)
    for (ch in folded) if (isNameChar(ch)) kept.append(ch)
    val collapsed = MULTI_SPACE.replace(kept, " ").trim(' ')
    return collapsed.take(NAME_MAX).trimEnd(' ')
}

/** Lowercase + fold for search/tokenizing (Turkish-aware: I, İ, ı and i all become i). */
fun foldForSearch(text: String): String = asciiLower(foldAscii(text))
