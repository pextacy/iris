package app.iris.core.codec

import app.iris.core.TestSpec
import app.iris.core.TestSpec.bool
import app.iris.core.TestSpec.num
import app.iris.core.TestSpec.str
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Replays every vector of spec/codec/golden.json; the Kotlin port must match byte-for-byte. */
class GoldenCodecTest {

    @Test
    fun goldenFileIsForThisCodecVersion() {
        assertEquals("I$CODEC_VERSION", TestSpec.golden.str("codec"))
        assertTrue(TestSpec.goldenList("encode").size >= 30)
        assertTrue(TestSpec.goldenList("decode").size >= 40)
    }

    @Test
    fun crcVectors() {
        for (v in TestSpec.goldenList("crc")) {
            val input = v.str("input")
            assertEquals("crc16 of '$input'", v.num("crc16").toInt(), crc16CcittFalse(input))
            assertEquals("crc chars of '$input'", v.str("chars"), crcChars(input))
        }
    }

    @Test
    fun foldVectors() {
        for (v in TestSpec.goldenList("fold")) {
            val input = v.str("input")
            assertEquals("foldAscii '$input'", v.str("foldAscii"), foldAscii(input))
            assertEquals("foldName '$input'", v.str("foldName"), foldName(input))
        }
    }

    @Test
    fun geohashEncodeVectors() {
        val gh = TestSpec.golden.getValue("geohash").jsonObject
        for (e in gh.getValue("encode").jsonArray) {
            val v = e.jsonObject
            assertEquals(v.toString(), v.str("hash"), encodeGeohash(v.num("lat"), v.num("lon"), v.num("precision").toInt()))
        }
    }

    @Test
    fun geohashDecodeVectors() {
        val gh = TestSpec.golden.getValue("geohash").jsonObject
        for (e in gh.getValue("decode").jsonArray) {
            val v = e.jsonObject
            val box = decodeGeohash(v.str("hash"))
            assertEquals(v.num("lat"), box.lat, 1e-12)
            assertEquals(v.num("lon"), box.lon, 1e-12)
            assertEquals(v.num("latErr"), box.latErr, 1e-12)
            assertEquals(v.num("lonErr"), box.lonErr, 1e-12)
        }
    }

    @Test
    fun encodeVectors() {
        val failures = mutableListOf<String>()
        for (v in TestSpec.goldenList("encode")) {
            val id = v.str("id")
            val exp = v.getValue("expected").jsonObject
            val r = encodeStatusJson(v["input"])
            if (exp.bool("ok")) {
                if (r !is EncodeResult.Ok) { failures += "$id: expected ok, got $r"; continue }
                if (r.code != exp.str("code")) failures += "$id: code ${r.code} != ${exp.str("code")}"
                exp["length"]?.let { if (r.code.length != it.jsonPrimitive.content.toInt()) failures += "$id: length ${r.code.length}" }
                if (r.code.length > CODE_MAX_LENGTH) failures += "$id: longer than $CODE_MAX_LENGTH"
            } else {
                if (r !is EncodeResult.Err) { failures += "$id: expected error, got $r"; continue }
                if (r.error.name != exp.str("error")) failures += "$id: error ${r.error} != ${exp.str("error")}"
                exp["field"]?.let { if (r.field != it.jsonPrimitive.content) failures += "$id: field ${r.field} != $it" }
            }
        }
        if (failures.isNotEmpty()) fail(failures.joinToString("\n"))
    }

    @Test
    fun decodeVectors() {
        val failures = mutableListOf<String>()
        for (v in TestSpec.goldenList("decode")) {
            val id = v.str("id")
            val exp = v.getValue("expected").jsonObject
            val r = decodeStatus(v.str("input"))
            if (exp.bool("ok")) {
                if (r !is DecodeResult.Ok) { failures += "$id: expected ok, got $r"; continue }
                if (r.code != exp.str("code")) failures += "$id: code ${r.code} != ${exp.str("code")}"
                val fields = exp.getValue("fields").jsonObject
                if (!TestSpec.jsonEquals(fields, r.fields.toJson())) failures += "$id: fields ${r.fields.toJson()} != $fields"
            } else {
                if (r !is DecodeResult.Err) { failures += "$id: expected error, got $r"; continue }
                if (r.error.name != exp.str("error")) failures += "$id: error ${r.error} != ${exp.str("error")}"
            }
        }
        if (failures.isNotEmpty()) fail(failures.joinToString("\n"))
    }

    @Test
    fun encodedGoldenCodesDecodeBackToCanonicalForm() {
        for (v in TestSpec.goldenList("encode")) {
            val exp = v.getValue("expected").jsonObject
            if (!exp.bool("ok")) continue
            val code = exp.str("code")
            val d = decodeStatus(code)
            assertTrue("${v.str("id")}: $d", d is DecodeResult.Ok)
            d as DecodeResult.Ok
            assertEquals(code, d.code)
            assertEquals(EncodeResult.Ok(code), encodeStatus(d.fields))
            assertEquals(listOf(code), decodeAll("hello $code bye").map { it.code })
        }
    }

    @Test
    fun decodeAllSkipsInvalidAndKeepsOrder() {
        val a = "I1|U|T2611181605|CRX"
        val b = "I1|H|T2611181605|C2D"
        val text = "first $a then broken I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CAA and $b"
        assertEquals(listOf(a, b), decodeAll(text).map { it.code })
        assertTrue(decodeAll("nothing here").isEmpty())
    }

    @Test
    fun decodeIsCaseAndWhitespaceTolerantButCanonicalises() {
        val r = decodeStatus("i1 | s |\n t2611181605 | cak")
        assertTrue(r is DecodeResult.Ok)
        assertEquals("I1|S|T2611181605|CAK", (r as DecodeResult.Ok).code)
    }

    @Test
    fun decodeNeverThrowsOnGarbage() {
        val rnd = java.util.Random(42)
        val alphabet = "I1|SHTUPJBNGCWFMXE0123456789abc \n ş😀"
        repeat(3000) {
            val s = buildString { repeat(rnd.nextInt(60)) { append(alphabet[rnd.nextInt(alphabet.length)]) } }
            decodeStatus(s)
            decodeAll(s)
        }
    }

    @Test
    fun withCrcProducesDecodableCodes() {
        val code = withCrc("I1|T|P1|B2|NE|T2611181605")
        assertEquals("I1|T|P1|B2|NE|T2611181605|CFS", code)
        val r = decodeStatus(code) as DecodeResult.Ok
        assertEquals(StatusState.T, r.fields.state)
        assertEquals(listOf(Need.E), r.fields.needs)
        assertEquals(null, r.fields.injured)
    }

    @Test
    fun typedEncodeCanonicalisesNeedsAndFoldsName() {
        val f = StatusFields(StatusState.H, needs = listOf(Need.E, Need.W, Need.E), t = "2026-11-18T16:05:00Z", name = "Ayşe")
        val r = encodeStatus(f) as EncodeResult.Ok
        assertEquals(r.code, (decodeStatus(r.code) as DecodeResult.Ok).code)
        assertTrue(r.code.startsWith("I1|H|NWE|T2611181605|UAyse|C"))
    }
}
