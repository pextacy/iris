package app.iris.core.codec

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SmsAndTimeTest {
    private val code = "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT"

    @Test
    fun smsBodyFoldsAndFits() {
        assertEquals("$code Yardima ihtiyacim var.", buildSmsBody(code, "  Yardıma   ihtiyacım var. "))
        assertEquals(code, buildSmsBody(code, "   "))
        val long = buildSmsBody(code, "x".repeat(500))
        assertEquals(SMS_BUDGET, long.length)
        assertTrue(long.endsWith("..."))
        assertTrue(long.all { it.code in 0x20..0x7E })
        assertEquals(code, buildSmsBody(code, "hello", budget = code.length))
    }

    @Test
    fun isoParsing() {
        assertEquals(UtcMinute(2026, 11, 18, 16, 5), parseIsoToUtcMinute("2026-11-18T19:05:59+03:00"))
        assertEquals(UtcMinute(2024, 2, 29, 0, 0), parseIsoToUtcMinute("2024-02-29T00:00Z"))
        assertNull(parseIsoToUtcMinute("2025-02-29T00:00:00Z"))
        assertNull(parseIsoToUtcMinute("2026-11-18 16:05"))
        assertEquals("2611181605", formatT(UtcMinute(2026, 11, 18, 16, 5)))
        assertEquals(UtcMinute(2026, 11, 18, 16, 5), parseT("2611181605"))
        assertNull(parseT("2613011200"))
        assertEquals("2026-11-18T16:05:00Z", toIso(parseT("2611181605")!!))
    }

    @Test
    fun geohashRoundTrip() {
        val h = encodeGeohash(41.0082, 28.9784, 7)
        val box = decodeGeohash(h)
        assertTrue(kotlin.math.abs(box.lat - 41.0082) <= box.latErr)
        assertTrue(kotlin.math.abs(box.lon - 28.9784) <= box.lonErr)
        assertTrue(isGeohash("SXK9G3W"))
        assertTrue(!isGeohash("sxk9g3a"))
        assertTrue(!isGeohash(""))
    }
}
