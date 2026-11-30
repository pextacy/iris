package app.iris.core.validator

import app.iris.core.codec.EncodeResult
import app.iris.core.codec.Need
import app.iris.core.codec.StatusState
import app.iris.core.codec.encodeStatus
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ValidatorTest {
    private val now = "2026-11-18T16:05:30Z"
    private fun j(s: String): JsonElement = Json.parseToJsonElement(s)
    private fun codes(r: ValidationResult) = r.errors.map { "${it.field}:${it.code}" }

    @Test
    fun fullValidObjectNormalises() {
        val r = validateStatusFields(
            j("""{"state":" h ","people":2,"injured":"1","building":2,"needs":["e","W","E"],"t":"2026-11-18T19:05:00+03:00","name":"Ayşe"}"""),
            now,
        )
        assertTrue(codes(r).toString(), r.ok)
        val f = r.fields!!
        assertEquals(StatusState.H, f.state)
        assertEquals(2, f.people)
        assertEquals(1, f.injured)
        assertEquals(2, f.building)
        assertEquals(listOf(Need.W, Need.E), f.needs)
        assertEquals("2026-11-18T16:05:00Z", f.t)
        assertEquals("Ayse", f.name)
        assertNull(f.geohash)
        val code = (encodeStatus(f) as EncodeResult.Ok).code
        assertTrue(code, code.startsWith("I1|H|P2|J1|B2|NWE|T2611181605|UAyse|C"))
    }

    @Test
    fun missingOptionalFieldsAreNullAndTimeDefaultsToNow() {
        val r = validateStatusFields(j("""{"state":"S","people":null,"injured":"","building":"null"}"""), now)
        assertTrue(r.ok)
        val f = r.fields!!
        assertNull(f.people); assertNull(f.injured); assertNull(f.building); assertNull(f.name)
        assertTrue(f.needs.isEmpty())
        assertEquals("2026-11-18T16:05:00Z", f.t)
    }

    @Test
    fun outOfRangeIsRejectedNotClamped() {
        val r = validateStatusFields(j("""{"state":"H","people":10,"injured":-1,"building":4}"""), now)
        assertFalse(r.ok)
        assertNull(r.fields)
        assertEquals(listOf("people:OUT_OF_RANGE", "injured:OUT_OF_RANGE", "building:OUT_OF_RANGE"), codes(r))
    }

    @Test
    fun fractionsBooleansAndWordsAreRejected() {
        for (bad in listOf("1.5", "true", "\"two\"", "\"1234\"", "[1]", "{}")) {
            val r = validateStatusFields(j("""{"state":"S","people":$bad}"""), now)
            assertEquals(bad, listOf("people:OUT_OF_RANGE"), codes(r))
        }
    }

    @Test
    fun badStateAndMissingState() {
        assertEquals(listOf("state:MISSING_FIELD"), codes(validateStatusFields(j("""{"people":1}"""), now)))
        assertEquals(listOf("state:BAD_STATE"), codes(validateStatusFields(j("""{"state":"X"}"""), now)))
        assertEquals(listOf("state:BAD_STATE"), codes(validateStatusFields(j("""{"state":1}"""), now)))
        assertEquals(listOf("state:BAD_STATE"), codes(validateStatusFields(j("""{"state":"SAFE"}"""), now)))
    }

    @Test
    fun needsLeniencyAndErrors() {
        val r = validateStatusFields(j("""{"state":"H","needs":"w, f"}"""), now)
        assertEquals(listOf(Need.W, Need.F), r.fields!!.needs)
        val bad = validateStatusFields(j("""{"state":"H","needs":["W","Q",3]}"""), now)
        assertEquals(listOf("needs[1]:BAD_NEEDS", "needs[2]:BAD_NEEDS"), codes(bad))
        assertEquals(listOf("needs:BAD_NEEDS"), codes(validateStatusFields(j("""{"state":"H","needs":5}"""), now)))
    }

    @Test
    fun modelGeohashIsIgnoredOnlyAppGeohashUsed() {
        val r = validateStatusFields(j("""{"state":"T","geohash":"sxk9g3w"}"""), now)
        assertTrue(r.ok)
        assertNull(r.fields!!.geohash)
        val withApp = validateStatusFields(j("""{"state":"T","geohash":"zzzzzzz"}"""), now, geohash = "SXK9G3WXYZ")
        assertEquals("sxk9g3w", withApp.fields!!.geohash)
        val badApp = validateStatusFields(j("""{"state":"T"}"""), now, geohash = "abc")
        assertEquals(listOf("geohash:BAD_GEOHASH"), codes(badApp))
    }

    @Test
    fun timeRules() {
        assertEquals(listOf("t:MISSING_FIELD"), codes(validateStatusFields(j("""{"state":"S"}"""))))
        assertEquals(listOf("t:BAD_TIME"), codes(validateStatusFields(j("""{"state":"S","t":"yesterday"}"""), now)))
        assertEquals(listOf("t:BAD_TIME"), codes(validateStatusFields(j("""{"state":"S","t":"2026-11-18T16:05:00"}"""), now)))
        assertEquals(listOf("t:BAD_TIME"), codes(validateStatusFields(j("""{"state":"S","t":"2100-01-01T00:00:00Z"}"""), now)))
        assertEquals(listOf("t:BAD_TIME"), codes(validateStatusFields(j("""{"state":"S"}"""), "nope")))
    }

    @Test
    fun nameRules() {
        assertEquals("Mehmet Ali K", validateStatusFields(j("""{"state":"S","name":"Mehmet Ali Kaya"}"""), now).fields!!.name)
        assertNull(validateStatusFields(j("""{"state":"S","name":"😀"}"""), now).fields!!.name)
        assertEquals(listOf("name:BAD_NAME"), codes(validateStatusFields(j("""{"state":"S","name":42}"""), now)))
    }

    @Test
    fun collectsAllErrorsAndIgnoresUnknownKeys() {
        val r = validateStatusFields(j("""{"state":"Z","people":11,"needs":["?"],"t":"x","name":[],"advice":"run"}"""), now)
        assertEquals(listOf("state:BAD_STATE", "people:OUT_OF_RANGE", "needs[0]:BAD_NEEDS", "t:BAD_TIME", "name:BAD_NAME"), codes(r))
        assertTrue(validateStatusFields(j("""{"state":"S","advice":"go outside"}"""), now).ok)
    }

    @Test
    fun nonObjectsAreMalformed() {
        for (v in listOf(null, JsonPrimitive("S"), j("[]"), j("null"))) {
            val r = validateStatusFields(v, now)
            assertFalse(r.ok)
            assertEquals("MALFORMED", r.errors.single().code)
        }
    }

    @Test
    fun validateStatusTextHandlesProseAndFences() {
        val r = validateStatusText("Sure! Here you go:\n```json\n{\"state\":\"I\",\"injured\":1}\n```\nStay safe.", now)
        assertTrue(r.ok)
        assertEquals(StatusState.I, r.fields!!.state)
        val bad = validateStatusText("I cannot help with that.", now)
        assertEquals(listOf(":MALFORMED"), codes(bad))
    }
}
