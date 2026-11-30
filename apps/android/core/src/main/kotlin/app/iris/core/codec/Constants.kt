package app.iris.core.codec

/** Codec version tag written as `I<VERSION>`. */
const val CODEC_VERSION: Int = 1

/** State letters, in spec order. */
val STATES: List<String> = listOf("S", "H", "T", "I", "U")

/** Canonical needs order. */
val NEEDS_ORDER: List<String> = listOf("W", "F", "M", "X", "C", "E")

/** Tagged fields after the state, in mandatory order. `C` (CRC) always last. */
val FIELD_ORDER: List<Char> = listOf('P', 'J', 'B', 'N', 'G', 'T', 'U')

const val NAME_MAX: Int = 12
const val GEOHASH_PRECISION: Int = 7

/** Max length of an encoded code. */
const val CODE_MAX_LENGTH: Int = 60

/** RFC 4648 base32 alphabet (used for the 2 CRC chars). */
const val BASE32_ALPHABET: String = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

/** Standard geohash base32 alphabet. */
const val GEOHASH_ALPHABET: String = "0123456789bcdefghjkmnpqrstuvwxyz"
