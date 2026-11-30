package app.iris.feature.qr

/**
 * An encoded QR symbol. Modules are addressed as ([x] column, [y] row), origin top-left; true = dark.
 * The quiet zone is not included (renderers add 4 light modules around it).
 */
class QrCode internal constructor(
    val version: Int,
    val mask: Int,
    val size: Int,
    private val modules: Array<BooleanArray>,
) {
    operator fun get(x: Int, y: Int): Boolean = modules[y][x]

    /** Rows as "1"/"0" strings (tests and debugging). */
    fun rows(): List<String> = modules.map { row -> row.joinToString("") { if (it) "1" else "0" } }
}

/**
 * Self-contained QR Code Model 2 encoder (ISO/IEC 18004): byte mode, error correction level M, versions 1-6
 * (up to 106 bytes). Enough for an `iris://board?code=...` link, so a status can be shown as a QR and scanned
 * by another phone with no connection. No external dependency.
 */
object QrEncoder {
    const val MIN_VERSION = 1
    const val MAX_VERSION = 6

    // Level M tables for versions 1..6 (index 0 unused).
    private val TOTAL_CODEWORDS = intArrayOf(0, 26, 44, 70, 100, 134, 172)
    private val EC_PER_BLOCK = intArrayOf(0, 10, 16, 26, 18, 24, 16)
    private val BLOCKS = intArrayOf(0, 1, 1, 1, 2, 2, 4)
    private val ALIGNMENT_CENTER = intArrayOf(0, 0, 18, 22, 26, 30, 34)
    private val REMAINDER_BITS = intArrayOf(0, 0, 7, 7, 7, 7, 7)

    /** Level M bits in the format information ("00"). */
    private const val EC_LEVEL_M_BITS = 0b00

    fun dataCodewords(version: Int): Int {
        require(version in MIN_VERSION..MAX_VERSION)
        return TOTAL_CODEWORDS[version] - EC_PER_BLOCK[version] * BLOCKS[version]
    }

    /** Max payload bytes in byte mode at level M (4-bit mode + 8-bit count header). */
    fun byteCapacity(version: Int): Int = (dataCodewords(version) * 8 - 12) / 8

    val MAX_BYTES: Int get() = byteCapacity(MAX_VERSION)

    /** Encodes [text] as UTF-8. Returns null when it does not fit version 6-M. */
    fun encode(text: String, mask: Int? = null): QrCode? = encodeBytes(text.toByteArray(Charsets.UTF_8), mask)

    /**
     * Encodes [data] in the smallest version that fits. [mask] forces a mask pattern (0-7); by default the mask
     * with the lowest penalty score is chosen, as the standard specifies.
     */
    fun encodeBytes(data: ByteArray, mask: Int? = null): QrCode? {
        require(mask == null || mask in 0..7) { "mask must be 0-7" }
        val version = (MIN_VERSION..MAX_VERSION).firstOrNull { data.size <= byteCapacity(it) } ?: return null
        val codewords = addErrorCorrection(dataCodewords(data, version), version)
        val size = version * 4 + 17
        val modules = Array(size) { BooleanArray(size) }
        val function = Array(size) { BooleanArray(size) }
        drawFunctionPatterns(version, modules, function)
        drawCodewords(codewords, version, modules, function)

        val chosen = mask ?: (0..7).minBy { m ->
            val trial = Array(size) { modules[it].copyOf() }
            applyMask(m, trial, function)
            drawFormatBits(m, trial, function)
            penalty(trial)
        }
        applyMask(chosen, modules, function)
        drawFormatBits(chosen, modules, function)
        return QrCode(version, chosen, size, modules)
    }

    // ---- Data -----------------------------------------------------------------------------------------

    /** Mode indicator, count, payload, terminator, bit padding, then 0xEC/0x11 pad codewords. */
    internal fun dataCodewords(data: ByteArray, version: Int): IntArray {
        val capacityBits = dataCodewords(version) * 8
        val bits = BitBuffer()
        bits.append(0b0100, 4)
        bits.append(data.size, 8)
        data.forEach { bits.append(it.toInt() and 0xFF, 8) }
        bits.append(0, minOf(4, capacityBits - bits.length))
        bits.append(0, (8 - bits.length % 8) % 8)
        val out = IntArray(capacityBits / 8)
        val filled = bits.length / 8
        for (i in 0 until filled) out[i] = bits.byteAt(i)
        for (i in filled until out.size) out[i] = if ((i - filled) % 2 == 0) 0xEC else 0x11
        return out
    }

    /** Splits into blocks, appends Reed-Solomon codewords and interleaves (all level M blocks have equal size). */
    internal fun addErrorCorrection(data: IntArray, version: Int): IntArray {
        val blocks = BLOCKS[version]
        val ecLen = EC_PER_BLOCK[version]
        val blockLen = data.size / blocks
        val dataBlocks = (0 until blocks).map { b -> data.copyOfRange(b * blockLen, (b + 1) * blockLen) }
        val ecBlocks = dataBlocks.map { reedSolomon(it, ecLen) }
        val out = ArrayList<Int>(TOTAL_CODEWORDS[version])
        for (i in 0 until blockLen) dataBlocks.forEach { out += it[i] }
        for (i in 0 until ecLen) ecBlocks.forEach { out += it[i] }
        return out.toIntArray()
    }

    /** Reed-Solomon remainder over GF(256) (polynomial 0x11D) with generator roots alpha^0..alpha^(ecLen-1). */
    internal fun reedSolomon(data: IntArray, ecLen: Int): IntArray {
        // Generator polynomial, highest degree first, leading 1 omitted.
        val gen = IntArray(ecLen).also { it[ecLen - 1] = 1 }
        var root = 1
        repeat(ecLen) {
            for (j in 0 until ecLen) {
                gen[j] = gfMul(gen[j], root)
                if (j + 1 < ecLen) gen[j] = gen[j] xor gen[j + 1]
            }
            root = gfMul(root, 0x02)
        }
        val rem = IntArray(ecLen)
        for (b in data) {
            val factor = b xor rem[0]
            System.arraycopy(rem, 1, rem, 0, ecLen - 1)
            rem[ecLen - 1] = 0
            for (j in 0 until ecLen) rem[j] = rem[j] xor gfMul(gen[j], factor)
        }
        return rem
    }

    private fun gfMul(x: Int, y: Int): Int {
        var z = 0
        for (i in 7 downTo 0) {
            z = (z shl 1) xor ((z ushr 7) * 0x11D)
            z = z xor (((y ushr i) and 1) * x)
        }
        return z
    }

    // ---- Matrix ---------------------------------------------------------------------------------------

    private fun set(x: Int, y: Int, dark: Boolean, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        modules[y][x] = dark
        function[y][x] = true
    }

    private fun drawFunctionPatterns(version: Int, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        val size = modules.size
        for (i in 0 until size) {
            set(6, i, i % 2 == 0, modules, function)
            set(i, 6, i % 2 == 0, modules, function)
        }
        drawFinder(3, 3, modules, function)
        drawFinder(size - 4, 3, modules, function)
        drawFinder(3, size - 4, modules, function)
        if (version >= 2) drawAlignment(ALIGNMENT_CENTER[version], ALIGNMENT_CENTER[version], modules, function)
        // Reserve the format areas now (real bits are drawn after masking); includes the dark module.
        drawFormatBits(0, modules, function)
    }

    /** Finder pattern with its separator, centred at (cx, cy). */
    private fun drawFinder(cx: Int, cy: Int, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        val size = modules.size
        for (dy in -4..4) for (dx in -4..4) {
            val x = cx + dx
            val y = cy + dy
            if (x !in 0 until size || y !in 0 until size) continue
            val d = maxOf(kotlin.math.abs(dx), kotlin.math.abs(dy))
            set(x, y, d != 2 && d != 4, modules, function)
        }
    }

    private fun drawAlignment(cx: Int, cy: Int, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        for (dy in -2..2) for (dx in -2..2) {
            set(cx + dx, cy + dy, maxOf(kotlin.math.abs(dx), kotlin.math.abs(dy)) != 1, modules, function)
        }
    }

    /** 15-bit format information for level M and [mask]: BCH(15,5) with generator 0x537, XOR 0x5412. */
    internal fun formatBits(mask: Int): Int {
        val data = (EC_LEVEL_M_BITS shl 3) or mask
        var rem = data
        repeat(10) { rem = (rem shl 1) xor ((rem ushr 9) * 0x537) }
        return ((data shl 10) or rem) xor 0x5412
    }

    private fun drawFormatBits(mask: Int, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        val size = modules.size
        val bits = formatBits(mask)
        fun bit(i: Int) = ((bits ushr i) and 1) != 0
        // Copy around the top-left finder.
        for (i in 0..5) set(8, i, bit(i), modules, function)
        set(8, 7, bit(6), modules, function)
        set(8, 8, bit(7), modules, function)
        set(7, 8, bit(8), modules, function)
        for (i in 9 until 15) set(14 - i, 8, bit(i), modules, function)
        // Second copy, split between the top-right and bottom-left finders.
        for (i in 0 until 8) set(size - 1 - i, 8, bit(i), modules, function)
        for (i in 8 until 15) set(8, size - 15 + i, bit(i), modules, function)
        set(8, size - 8, true, modules, function) // Dark module.
    }

    /** Zigzag placement in 2-module columns from the bottom-right, skipping the vertical timing column. */
    private fun drawCodewords(codewords: IntArray, version: Int, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        val size = modules.size
        val totalBits = codewords.size * 8 + REMAINDER_BITS[version]
        var i = 0
        var right = size - 1
        while (right >= 1) {
            if (right == 6) right = 5
            val upward = ((right + 1) and 2) == 0
            for (vert in 0 until size) {
                val y = if (upward) size - 1 - vert else vert
                for (j in 0..1) {
                    val x = right - j
                    if (function[y][x] || i >= totalBits) continue
                    // Remainder bits after the last codeword are light (0).
                    modules[y][x] = i < codewords.size * 8 && ((codewords[i ushr 3] ushr (7 - (i and 7))) and 1) != 0
                    i++
                }
            }
            right -= 2
        }
    }

    internal fun maskBit(mask: Int, x: Int, y: Int): Boolean = when (mask) {
        0 -> (x + y) % 2 == 0
        1 -> y % 2 == 0
        2 -> x % 3 == 0
        3 -> (x + y) % 3 == 0
        4 -> (x / 3 + y / 2) % 2 == 0
        5 -> x * y % 2 + x * y % 3 == 0
        6 -> (x * y % 2 + x * y % 3) % 2 == 0
        7 -> ((x + y) % 2 + x * y % 3) % 2 == 0
        else -> throw IllegalArgumentException("mask $mask")
    }

    private fun applyMask(mask: Int, modules: Array<BooleanArray>, function: Array<BooleanArray>) {
        for (y in modules.indices) for (x in modules.indices) {
            if (!function[y][x] && maskBit(mask, x, y)) modules[y][x] = !modules[y][x]
        }
    }

    // ---- Mask penalty (ISO/IEC 18004 section 8.8.2) -------------------------------------------------

    internal fun penalty(m: Array<BooleanArray>): Int {
        val size = m.size
        var score = 0
        // N1: runs of 5+ same-colour modules; N3: finder-like 1:1:3:1:1 with 4 light modules on a side.
        for (line in 0 until size) {
            for (horizontal in listOf(true, false)) {
                fun at(i: Int) = if (horizontal) m[line][i] else m[i][line]
                var run = 1
                for (i in 1 until size) {
                    if (at(i) == at(i - 1)) {
                        run++
                    } else {
                        if (run >= 5) score += 3 + (run - 5)
                        run = 1
                    }
                }
                if (run >= 5) score += 3 + (run - 5)
                for (i in 0..size - 7) {
                    val core = at(i) && !at(i + 1) && at(i + 2) && at(i + 3) && at(i + 4) && !at(i + 5) && at(i + 6)
                    if (!core) continue
                    val lightBefore = (1..4).all { k -> i - k < 0 || !at(i - k) }
                    val lightAfter = (1..4).all { k -> i + 6 + k >= size || !at(i + 6 + k) }
                    if (lightBefore) score += 40
                    if (lightAfter) score += 40
                }
            }
        }
        // N2: 2x2 blocks of one colour.
        for (y in 0 until size - 1) for (x in 0 until size - 1) {
            val c = m[y][x]
            if (c == m[y][x + 1] && c == m[y + 1][x] && c == m[y + 1][x + 1]) score += 3
        }
        // N4: 10 points per 5% deviation of dark modules from 50%.
        val dark = m.sumOf { row -> row.count { it } }
        val total = size * size
        val k = kotlin.math.abs(dark * 20 - total * 10) / total
        score += k * 10
        return score
    }

    private class BitBuffer {
        private val bits = ArrayList<Boolean>()
        val length: Int get() = bits.size

        fun append(value: Int, count: Int) {
            for (i in count - 1 downTo 0) bits += ((value ushr i) and 1) != 0
        }

        fun byteAt(index: Int): Int {
            var v = 0
            for (i in 0 until 8) v = (v shl 1) or (if (bits[index * 8 + i]) 1 else 0)
            return v
        }
    }
}
