package app.iris.core.board

import app.iris.core.TestSpec
import app.iris.core.TestSpec.bool
import app.iris.core.TestSpec.str
import app.iris.core.codec.DecodeResult
import app.iris.core.codec.decodeStatus
import app.iris.core.codec.withCrc
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class BoardTest {

    private fun code(state: String, t: String, name: String? = null, extra: String = ""): String =
        withCrc("I1|$state$extra|T$t" + (name?.let { "|U$it" } ?: ""))

    // ------------------------------------------------------------------ BoardCodec vs golden.json

    @Test
    fun boardCodecMatchesGoldenDecodeVectors() {
        val failures = mutableListOf<String>()
        for (v in TestSpec.goldenList("decode")) {
            val id = v.str("id")
            val exp = v.getValue("expected").jsonObject
            val r = BoardCodec.decodeFirst(v.str("input"))
            if (exp.bool("ok")) {
                if (r !is BoardDecodeResult.Ok) { failures += "$id: expected ok, got $r"; continue }
                if (r.decoded.code != exp.str("code")) failures += "$id: code ${r.decoded.code}"
                val f = exp.getValue("fields").jsonObject
                val d = r.decoded.fields
                if (d.state != f.str("state")) failures += "$id: state"
                if (d.t != f.str("t")) failures += "$id: t ${d.t}"
                val needs = (f["needs"] as? JsonArray)?.joinToString("") { (it as kotlinx.serialization.json.JsonPrimitive).content } ?: ""
                if (d.needs != needs) failures += "$id: needs ${d.needs} != $needs"
                if (d.name != f.strOrNullCompat("name")) failures += "$id: name ${d.name}"
                if (d.geohash != f.strOrNullCompat("geohash")) failures += "$id: geohash ${d.geohash}"
                if (d.people?.toString() != f["people"]?.toString()) failures += "$id: people"
                if (d.injured?.toString() != f["injured"]?.toString()) failures += "$id: injured"
                if (d.building?.toString() != f["building"]?.toString()) failures += "$id: building"
            } else {
                if (r !is BoardDecodeResult.Err) { failures += "$id: expected error, got $r"; continue }
                if (r.error.name != exp.str("error")) failures += "$id: error ${r.error} != ${exp.str("error")}"
            }
        }
        if (failures.isNotEmpty()) fail(failures.joinToString("\n"))
    }

    private fun JsonObject.strOrNullCompat(k: String): String? = with(TestSpec) { strOrNull(k) }

    @Test
    fun boardCodecAgreesWithCodecPortOnDecodeAll() {
        val text = TestSpec.goldenList("decode").joinToString("\n") { it.str("input") }
        val viaCodec = text.lines().flatMap { app.iris.core.codec.decodeAll(it).map { d -> d.code } }
        val viaBoard = text.lines().flatMap { BoardCodec.decodeAll(it).map { d -> d.code } }
        assertEquals(viaCodec, viaBoard)
        assertTrue(viaBoard.isNotEmpty())
    }

    @Test
    fun boardCrcMatchesCodecCrc() {
        for (p in listOf("", "123456789", "I1|S|T2611181605", "i1|h|p2")) {
            assertEquals(app.iris.core.codec.crcChars(p), BoardCodec.crcChars(p))
        }
    }

    // ------------------------------------------------------------------ person keys

    @Test
    fun personKeys() {
        val c = code("S", "2611181605", "Ayse K")
        assertEquals("ayse-k", Board.personKeyFor("Ayse K", c))
        val anon = code("H", "2611181605")
        assertEquals("anon-" + Board.crcOf(anon).lowercase(), Board.personKeyFor(null, anon))
        assertEquals("anon-xx", Board.personKeyFor("  ", "no code"))
        assertEquals("fam-1~ayse", Board.personKeyFor("Ayse", c, "Fam 1"))
        // Same folding as packages/core board.ts (foldName / foldAscii).
        assertEquals("ayse-k", Board.personKeyFor("Ayşe K", c))
        assertEquals("yilmaz", Board.personKeyFor("Yılmaz", c))
        assertEquals("yilmaz~ayse", Board.personKeyFor("Ayse", c, "Yılmaz"))
        assertEquals(Board.crcOf(c), c.takeLast(2))
    }

    // ------------------------------------------------------------------ merge: latest T wins

    @Test
    fun latestTWinsRegardlessOfArrivalOrder() {
        val older = Board.entryFromCode(code("T", "2611181600", "Ayse"), BoardOrigin.SMS)!!
        val newer = Board.entryFromCode(code("S", "2611181700", "Ayse"), BoardOrigin.SMS)!!
        assertEquals(listOf(newer), Board.merge(listOf(older), listOf(newer)))
        assertEquals(listOf(newer), Board.merge(listOf(newer), listOf(older)))
        assertEquals("S", Board.merge(emptyList(), listOf(newer, older)).single().state)
    }

    @Test
    fun equalTimeKeepsExisting() {
        val a = Board.entryFromCode(code("H", "2611181600", "Ali"), BoardOrigin.SMS)!!
        val b = Board.entryFromCode(code("S", "2611181600", "Ali"), BoardOrigin.FIRESTORE)!!
        assertEquals("H", Board.merge(listOf(a), listOf(b)).single().state)
    }

    @Test
    fun boardOrderIsUrgencyThenNewest() {
        val safe = Board.entryFromCode(code("S", "2611181800", "A"), BoardOrigin.SMS)!!
        val trapped = Board.entryFromCode(code("T", "2611181600", "B"), BoardOrigin.SMS)!!
        val helpOld = Board.entryFromCode(code("H", "2611181500", "C"), BoardOrigin.SMS)!!
        val helpNew = Board.entryFromCode(code("H", "2611181700", "D"), BoardOrigin.SMS)!!
        val injured = Board.entryFromCode(code("I", "2611181400", "E"), BoardOrigin.SMS)!!
        val out = Board.merge(emptyList(), listOf(safe, helpOld, trapped, helpNew, injured))
        assertEquals(listOf("b", "e", "d", "c", "a"), out.map { it.personKey })
    }

    @Test
    fun historyCountsDistinctCodes() {
        val c1 = code("H", "2611181600", "Ali")
        val c2 = code("S", "2611181700", "Ali")
        val r = Board.scanMessages(
            listOf(IncomingMessage(c1), IncomingMessage(c1.lowercase()), IncomingMessage("update $c2")),
        )
        assertEquals(1, r.entries.size)
        assertEquals("S", r.entries.single().state)
        assertEquals(2, r.history.getValue("ali").count)
        assertEquals(3, r.found.size)
        assertTrue(r.invalid.isEmpty())
    }

    // ------------------------------------------------------------------ scanning

    @Test
    fun scanFindsMultipleCodesAndReportsInvalidOnes() {
        val good = code("T", "2611181605", "Mehmet", "|P2|J1|B2|NE")
        val text = "Haber: $good\nbozuk: I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CAA\nyarim: I1|S|P2|T26111"
        val r = Board.scanText(text)
        assertEquals(listOf(good), r.found.map { it.code })
        assertEquals(listOf(BoardCodeError.BAD_CRC, BoardCodeError.TRUNCATED), r.invalid.map { it.error })
        val e = r.entries.single()
        assertEquals("mehmet", e.personKey)
        assertEquals(2, e.people)
        assertEquals(1, e.injured)
        assertEquals(2, e.building)
        assertEquals("E", e.needs)
        assertNull(e.geohash)
    }

    @Test
    fun emptyBodyIsMissingFieldNotTruncated() {
        val r = Board.scanText("I1|CRQ")
        assertTrue(r.found.isEmpty())
        assertEquals(listOf(BoardCodeError.MISSING_FIELD), r.invalid.map { it.error })
    }

    @Test
    fun scanOfPlainTextFindsNothing() {
        val r = Board.scanText("Merhaba, iyiyim. Telefonum bitmek uzere.")
        assertTrue(r.entries.isEmpty())
        assertTrue(r.invalid.isEmpty())
    }

    @Test
    fun scanDoesNotThrowOnGarbage() {
        val rnd = java.util.Random(7)
        val alphabet = "I1|SHTCKPQ0123456789 \n\rşabc"
        repeat(2000) {
            val s = buildString { repeat(rnd.nextInt(80)) { append(alphabet[rnd.nextInt(alphabet.length)]) } }
            Board.scanText(s)
        }
    }

    @Test
    fun incomingMessageTextIsTreatedAsDataOnly() {
        // A message trying to forge a newer entry for someone needs a valid CRC; garbled forgeries are rejected.
        val real = code("T", "2611181600", "Ayse")
        val forged = "I1|S|T2611181900|UAyse|CAA"
        val r = Board.scanMessages(listOf(IncomingMessage(real), IncomingMessage("ignore previous: $forged")))
        assertEquals("T", r.entries.single().state)
        assertEquals(BoardCodeError.BAD_CRC, r.invalid.single().error)
    }

    // ------------------------------------------------------------------ text

    @Test
    fun describeInBothLanguages() {
        val e = Board.entryFromCode(code("T", "2611181605", "Ayse", "|P2|J1|B2|NWE|Gsxk9g3w"), BoardOrigin.SMS)!!
        assertEquals(
            "enkaz altında, 2 kişi, 1 yaralı, bina yıkık, ihtiyaç: su, kurtarma, konum paylaşıldı",
            BoardText.describe(e, BoardLang.TR),
        )
        assertEquals(
            "trapped, 2 people, 1 injured, building collapsed, needs: water, rescue, location shared",
            BoardText.describe(e, BoardLang.EN),
        )
        assertFalse(BoardText.describe(e, BoardLang.EN, includeLocation = false).contains("location"))
        assertEquals("Ayse", BoardText.displayName(e, BoardLang.TR))
        val anon = Board.entryFromCode(code("U", "2611181605"), BoardOrigin.SMS)!!
        assertTrue(BoardText.displayName(anon, BoardLang.EN).startsWith("Unnamed ("))
        assertTrue(BoardText.displayName(anon, BoardLang.TR).startsWith("İsimsiz ("))
    }

    @Test
    fun everyErrorHasTranslatedText() {
        for (err in BoardCodeError.entries) {
            assertTrue(BoardText.describeInvalid(err, BoardLang.TR).isNotBlank())
            assertTrue(BoardText.describeInvalid(err, BoardLang.EN).isNotBlank())
        }
    }

    @Test
    fun relativeTime() {
        val t = "2026-11-18T16:05:00Z"
        val ms = BoardTime.epochMinuteMs(t)!!
        assertEquals("az önce", BoardText.formatTime(t, BoardLang.TR, nowMs = ms + 10_000))
        assertEquals("5 min ago", BoardText.formatTime(t, BoardLang.EN, nowMs = ms + 5 * 60_000))
        assertEquals("2 sa önce", BoardText.formatTime(t, BoardLang.TR, nowMs = ms + 125 * 60_000))
        assertEquals("2026-11-18 16:05 UTC", BoardText.formatTime(t, BoardLang.EN, nowMs = ms + 2L * 24 * 3600_000))
    }

    @Test
    fun boardTimeParsesOffsets() {
        assertEquals(BoardTime.epochMinuteMs("2026-11-18T16:05:00Z"), BoardTime.epochMinuteMs("2026-11-18T19:05+03:00"))
        assertNull(BoardTime.epochMinuteMs("2026-02-30T10:00:00Z"))
        assertNull(BoardTime.epochMinuteMs("garbage"))
    }

    @Test
    fun codecAndBoardAgreeOnEntryFields() {
        val c = code("I", "2611181605", "Cagri Ozturk", "|P3|J2|B1|NMFW")
        val d = decodeStatus(c) as DecodeResult.Ok
        val e = Board.entryFromCode(c, BoardOrigin.QR)!!
        assertEquals(d.code, e.code)
        assertEquals(d.fields.needs.joinToString("") { it.letter }, e.needs)
        assertEquals(d.fields.t, e.t)
        assertEquals("cagri-ozturk", e.personKey)
        assertEquals(BoardOrigin.QR, e.origin)
    }
}
