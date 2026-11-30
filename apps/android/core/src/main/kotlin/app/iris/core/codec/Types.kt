package app.iris.core.codec

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** Status state letter: S safe, H need help, T trapped, I injured person with me, U unknown. */
enum class StatusState {
    S, H, T, I, U;

    val letter: String get() = name

    companion object {
        /** Exact (case-sensitive) letter lookup. */
        fun fromLetter(letter: String): StatusState? = entries.firstOrNull { it.name == letter }
    }
}

/**
 * Need letter: W water, F food, M medicine, X shelter, C charging, E rescue.
 * Declaration order IS the canonical code order W, F, M, X, C, E.
 */
enum class Need {
    W, F, M, X, C, E;

    val letter: String get() = name

    companion object {
        fun fromLetter(letter: String): Need? = entries.firstOrNull { it.name == letter }

        /** Dedupe and sort into canonical order. */
        fun canonical(needs: Collection<Need>): List<Need> = entries.filter { it in needs }
    }
}

/** Codec error codes (spec/codec/schema.json#/codec/errors). Names match the spec strings exactly. */
enum class CodecError {
    NOT_FOUND,
    UNKNOWN_VERSION,
    MALFORMED,
    BAD_CRC,
    MISSING_FIELD,
    BAD_STATE,
    OUT_OF_RANGE,
    BAD_NEEDS,
    BAD_GEOHASH,
    BAD_TIME,
    BAD_NAME,
}

/**
 * Structured status fields (what the model fills and the validator checks).
 * Mirrors packages/core/src/types.ts StatusFields. Optional fields are null when absent.
 *
 * @property people people with me, 0-9
 * @property injured injured with me, 0-9
 * @property building 0 ok, 1 damaged, 2 collapsed, 3 we are outside
 * @property needs canonical order once validated/decoded
 * @property geohash lowercase, 7 chars when decoded; present only when the user added location
 * @property t UTC ISO time; decoded form is always `YYYY-MM-DDTHH:mm:00Z`
 * @property name ASCII-folded name, max 12 chars
 */
data class StatusFields(
    val state: StatusState,
    val people: Int? = null,
    val injured: Int? = null,
    val building: Int? = null,
    val needs: List<Need> = emptyList(),
    val geohash: String? = null,
    val t: String,
    val name: String? = null,
) {
    /**
     * JSON form in canonical key order (state, people?, injured?, building?, needs, geohash?, t, name?),
     * absent optional fields omitted. Matches the `fields` objects in spec/codec/golden.json.
     */
    fun toJson(): JsonObject = buildJsonObject {
        put("state", state.letter)
        people?.let { put("people", it) }
        injured?.let { put("injured", it) }
        building?.let { put("building", it) }
        put("needs", JsonArray(needs.map { JsonPrimitive(it.letter) }))
        geohash?.let { put("geohash", it) }
        put("t", t)
        name?.let { put("name", it) }
    }
}

sealed interface DecodeResult {
    val ok: Boolean

    /** [fields] has absent optional fields as null; [code] is the canonical re-encoding. */
    data class Ok(val fields: StatusFields, val code: String) : DecodeResult {
        override val ok: Boolean get() = true
    }

    data class Err(val error: CodecError, val message: String) : DecodeResult {
        override val ok: Boolean get() = false
    }
}

sealed interface EncodeResult {
    val ok: Boolean

    data class Ok(val code: String) : EncodeResult {
        override val ok: Boolean get() = true
    }

    /** [field] is a StatusFields key ("state", "people", ...) or "code". */
    data class Err(val error: CodecError, val field: String, val message: String) : EncodeResult {
        override val ok: Boolean get() = false
    }
}
