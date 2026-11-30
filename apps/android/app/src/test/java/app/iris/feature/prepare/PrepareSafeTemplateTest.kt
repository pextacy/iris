package app.iris.feature.prepare

import app.iris.core.codec.DecodeResult
import app.iris.core.codec.StatusState
import app.iris.core.codec.decodeStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class PrepareSafeTemplateTest {
    private val now = Instant.parse("2026-11-18T16:05:42Z").toEpochMilli()

    private fun ok(r: SafeTemplate.Result): SafeTemplate.Result.Ok {
        assertTrue(r.toString(), r is SafeTemplate.Result.Ok)
        return r as SafeTemplate.Result.Ok
    }

    @Test
    fun bareSafeCodeMatchesGoldenShape() {
        val r = ok(SafeTemplate.build("", null, SafeTemplate.LineLang.EN, now))
        assertEquals("I1|S|T2611181605|CAK", r.code)
        assertEquals("I1|S|T2611181605|CAK I'm safe.", r.body)
    }

    @Test
    fun memberNameAndPeopleDecodeBack() {
        val r = ok(SafeTemplate.build("Ayşe Yılmaz-Öztürk", 3, SafeTemplate.LineLang.TR, now))
        val d = decodeStatus(r.body) as DecodeResult.Ok
        assertEquals(r.code, d.code)
        assertEquals(StatusState.S, d.fields.state)
        assertEquals(3, d.fields.people)
        assertEquals("Ayse Yilmaz-", d.fields.name)
        assertEquals("2026-11-18T16:05:00Z", d.fields.t)
        assertNull(d.fields.geohash)
        assertTrue(d.fields.needs.isEmpty())
        assertTrue(r.body, r.body.endsWith("Iyiyim. Yanimda 3 kisi. - Ayse Yilmaz-"))
    }

    @Test
    fun timeIsTheTapTime() {
        val later = ok(SafeTemplate.build("Ali", null, SafeTemplate.LineLang.EN, now + 3_600_000))
        val d = decodeStatus(later.code) as DecodeResult.Ok
        assertEquals("2026-11-18T17:05:00Z", d.fields.t)
    }

    @Test
    fun outOfRangePeopleIsLeftOutAndZeroIsKept() {
        val big = decodeStatus(ok(SafeTemplate.build("Ali", 12, SafeTemplate.LineLang.EN, now)).code) as DecodeResult.Ok
        assertNull(big.fields.people)
        val zero = ok(SafeTemplate.build("Ali", 0, SafeTemplate.LineLang.EN, now))
        assertEquals(0, (decodeStatus(zero.code) as DecodeResult.Ok).fields.people)
        assertEquals("${zero.code} I'm safe. - Ali", zero.body)
    }

    @Test
    fun bodyIsAsciiAndFitsOneGsmSms() {
        for (lang in SafeTemplate.LineLang.entries) {
            for (people in listOf(null, 0, 9)) {
                val r = ok(SafeTemplate.build("Çağlar Şükrü Ğİ", people, lang, now))
                assertTrue(r.body, r.body.all { it.code in 0x20..0x7E })
                assertTrue(r.body, SafeTemplate.septets(r.body) <= 160)
                assertTrue(decodeStatus(r.body) is DecodeResult.Ok)
            }
        }
    }

    @Test
    fun fittingBodyTruncatesLongLinesBySeptets() {
        val code = ok(SafeTemplate.build("Ali", 2, SafeTemplate.LineLang.EN, now)).code
        val body = SafeTemplate.fittingBody(code, "x".repeat(400) + " | {braces}")
        assertTrue(body.startsWith("$code "))
        assertTrue(body.endsWith("..."))
        assertTrue(SafeTemplate.septets(body) <= 160)
    }

    @Test
    fun lineLanguageFollowsLocale() {
        assertEquals(SafeTemplate.LineLang.TR, SafeTemplate.lineLangFor("tr"))
        assertEquals(SafeTemplate.LineLang.EN, SafeTemplate.lineLangFor("en"))
        assertEquals(SafeTemplate.LineLang.EN, SafeTemplate.lineLangFor(null))
    }
}
