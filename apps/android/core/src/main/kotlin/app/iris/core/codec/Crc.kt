package app.iris.core.codec

/**
 * CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, no reflection, xorout 0x0000.
 * Check value: crc16CcittFalse("123456789") == 0x29B1.
 * Input must be ASCII: each UTF-16 unit contributes its low byte (same as the TS reference).
 */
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

/** ASCII-only uppercase (a-z -> A-Z), every other char untouched. Locale-independent. */
fun asciiUpper(s: String): String {
    val sb = StringBuilder(s.length)
    for (ch in s) sb.append(if (ch in 'a'..'z') (ch.code - 0x20).toChar() else ch)
    return sb.toString()
}

/** ASCII-only lowercase (A-Z -> a-z), every other char untouched. Locale-independent. */
fun asciiLower(s: String): String {
    val sb = StringBuilder(s.length)
    for (ch in s) sb.append(if (ch in 'A'..'Z') (ch.code + 0x20).toChar() else ch)
    return sb.toString()
}

/**
 * The 2 CRC chars for a code prefix (everything before `|C`).
 * crc = crc16(asciiUpper(prefix)); v = crc >> 6 (top 10 bits);
 * chars = ALPHA[(v >> 5) & 31] + ALPHA[v & 31] with the RFC 4648 alphabet.
 */
fun crcChars(prefix: String): String {
    val v = crc16CcittFalse(asciiUpper(prefix)) shr 6
    return "${BASE32_ALPHABET[(v shr 5) and 31]}${BASE32_ALPHABET[v and 31]}"
}
