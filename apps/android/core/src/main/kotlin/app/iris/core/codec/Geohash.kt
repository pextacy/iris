package app.iris.core.codec

/**
 * Standard geohash encoding (Niemeyer). Bits alternate starting with longitude;
 * each step bisects the interval and emits 1 when value >= mid. Lowercase output.
 * @throws IllegalArgumentException when lat/lon are not finite or out of range
 */
fun encodeGeohash(lat: Double, lon: Double, precision: Int = GEOHASH_PRECISION): String {
    require(lat.isFinite() && lon.isFinite() && lat in -90.0..90.0 && lon in -180.0..180.0) {
        "lat/lon out of range"
    }
    var latMin = -90.0
    var latMax = 90.0
    var lonMin = -180.0
    var lonMax = 180.0
    val hash = StringBuilder(precision)
    var bit = 0
    var ch = 0
    var even = true
    while (hash.length < precision) {
        if (even) {
            val mid = (lonMin + lonMax) / 2
            if (lon >= mid) {
                ch = (ch shl 1) or 1; lonMin = mid
            } else {
                ch = ch shl 1; lonMax = mid
            }
        } else {
            val mid = (latMin + latMax) / 2
            if (lat >= mid) {
                ch = (ch shl 1) or 1; latMin = mid
            } else {
                ch = ch shl 1; latMax = mid
            }
        }
        even = !even
        if (++bit == 5) {
            hash.append(GEOHASH_ALPHABET[ch])
            bit = 0
            ch = 0
        }
    }
    return hash.toString()
}

/** Cell centre ([lat], [lon]) and half-height / half-width errors in degrees. */
data class GeohashBox(val lat: Double, val lon: Double, val latErr: Double, val lonErr: Double)

/**
 * True if [hash] is non-empty and only uses geohash alphabet chars (case-insensitive).
 * Uses the same Unicode lowercasing as the TS reference (`toLowerCase`), so results agree on any input.
 */
fun isGeohash(hash: String): Boolean {
    if (hash.isEmpty()) return false
    val lower = hash.lowercase()
    var i = 0
    while (i < lower.length) {
        val cp = lower.codePointAt(i)
        i += Character.charCount(cp)
        if (cp > 0x7F || GEOHASH_ALPHABET.indexOf(cp.toChar()) < 0) return false
    }
    return true
}

/**
 * Decode a geohash to its cell centre and error.
 * @throws IllegalArgumentException on invalid chars
 */
fun decodeGeohash(hash: String): GeohashBox {
    require(isGeohash(hash)) { "invalid geohash" }
    var latMin = -90.0
    var latMax = 90.0
    var lonMin = -180.0
    var lonMax = 180.0
    var even = true
    for (c in hash.lowercase()) {
        val idx = GEOHASH_ALPHABET.indexOf(c)
        for (b in 4 downTo 0) {
            val on = (idx shr b) and 1
            if (even) {
                val mid = (lonMin + lonMax) / 2
                if (on == 1) lonMin = mid else lonMax = mid
            } else {
                val mid = (latMin + latMax) / 2
                if (on == 1) latMin = mid else latMax = mid
            }
            even = !even
        }
    }
    return GeohashBox(
        lat = (latMin + latMax) / 2,
        lon = (lonMin + lonMax) / 2,
        latErr = (latMax - latMin) / 2,
        lonErr = (lonMax - lonMin) / 2,
    )
}
