package app.iris.feature.composer

import app.iris.core.codec.EncodeResult
import app.iris.core.codec.StatusFields
import app.iris.core.codec.encodeGeohash
import app.iris.core.codec.encodeStatus
import app.iris.core.validator.ParseJsonResult
import app.iris.core.validator.parseModelJson
import app.iris.core.validator.validateStatusFields
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * The ONLY file in the composer that touches the Kotlin core port (:core, packages app.iris.core.*):
 * validator (validateStatusFields, parseModelJson) and codec (encodeStatus, encodeGeohash).
 */
internal object CoreBridge {

    /** Normalised status as the composer form holds it. All values already range-checked by core. */
    data class Validated(
        val state: StatusLetter,
        val people: Int?,
        val injured: Int?,
        val building: Int?,
        val needs: Set<NeedLetter>,
        val geohash: String?,
        val t: String,
        val name: String?,
    )

    data class Problem(val field: String, val code: String, val message: String)

    sealed interface Outcome {
        data class Ok(val fields: Validated, val code: String) : Outcome
        data class Invalid(val problems: List<Problem>) : Outcome
    }

    /**
     * Validates an untrusted JSON value (model output or the manual form) with the core validator, then
     * encodes it with the core codec. [geohash] is app-provided only (never from the model). Never throws.
     */
    fun validateAndEncode(raw: JsonElement, nowIso: String, geohash: String?): Outcome = try {
        val result = validateStatusFields(raw, now = nowIso, geohash = geohash)
        val fields = result.fields
        if (!result.ok || fields == null) {
            Outcome.Invalid(result.errors.map { Problem(it.field, it.code, it.message) })
        } else {
            when (val enc = encodeStatus(fields)) {
                is EncodeResult.Ok -> Outcome.Ok(toValidated(fields), enc.code)
                is EncodeResult.Err -> Outcome.Invalid(listOf(Problem(enc.field, enc.error.name, enc.message)))
            }
        }
    } catch (t: Throwable) {
        Outcome.Invalid(listOf(Problem("", "MALFORMED", t.message ?: t.javaClass.simpleName)))
    }

    /** Validates only (no encode), used to turn model output into form values. */
    fun validateOnly(raw: JsonElement, nowIso: String): Outcome = validateAndEncode(raw, nowIso, geohash = null)

    /** 7-char geohash (~150 m) for a position the user chose to add. Null if out of range. */
    fun geohash(lat: Double, lon: Double): String? = try {
        encodeGeohash(lat, lon, 7)
    } catch (_: Throwable) {
        null
    }

    /** Model output text -> JSON (tolerates prose and ``` fences; never evaluates anything). */
    fun parseModelOutput(text: String): JsonElement? =
        (parseModelJson(text) as? ParseJsonResult.Ok)?.value

    private fun toValidated(f: StatusFields): Validated = Validated(
        state = StatusLetter.from(f.state.letter) ?: StatusLetter.U,
        people = f.people,
        injured = f.injured,
        building = f.building,
        needs = f.needs.mapNotNull { NeedLetter.from(it.letter) }.toSet(),
        geohash = f.geohash,
        t = f.t,
        name = f.name,
    )

    /** Builds the JSON object the validator expects from the review form (same shape as the model output). */
    fun formJson(form: StatusForm): JsonObject = JsonObject(
        buildMap<String, JsonElement> {
            put("state", JsonPrimitive(form.state.letter))
            put("people", form.people?.let { JsonPrimitive(it) } ?: JsonNull)
            put("injured", form.injured?.let { JsonPrimitive(it) } ?: JsonNull)
            put("building", form.building?.let { JsonPrimitive(it) } ?: JsonNull)
            put("needs", JsonArray(NeedLetter.entries.filter { it in form.needs }.map { JsonPrimitive(it.letter) }))
            put("name", form.name.trim().takeIf { it.isNotEmpty() }?.let { JsonPrimitive(it) } ?: JsonNull)
        },
    )
}
