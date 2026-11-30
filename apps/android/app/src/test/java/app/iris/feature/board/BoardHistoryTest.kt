package app.iris.feature.board

import app.iris.core.board.Board
import app.iris.core.board.BoardEntry
import app.iris.core.board.BoardOrigin
import app.iris.core.board.HISTORY_MAX_CODES
import app.iris.core.board.PersonHistory
import app.iris.core.codec.EncodeResult
import app.iris.core.codec.Need
import app.iris.core.codec.StatusFields
import app.iris.core.codec.StatusState
import app.iris.core.codec.encodeStatus
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardHistoryTest {
    private fun code(state: StatusState, t: String, needs: List<Need> = emptyList(), geohash: String? = null): String =
        (encodeStatus(StatusFields(state = state, needs = needs, geohash = geohash, t = t, name = "Ayse")) as EncodeResult.Ok).code

    private fun entry(code: String): BoardEntry = Board.entryFromCode(code, BoardOrigin.SMS)!!

    @Test
    fun newestFirstByStatusTimeNotArrival() {
        val a = code(StatusState.T, "2026-11-18T10:00:00Z", listOf(Need.E))
        val b = code(StatusState.H, "2026-11-18T12:30:00Z", listOf(Need.W, Need.M), geohash = "sxk9g3w")
        val c = code(StatusState.S, "2026-11-18T11:15:00Z")
        // Arrival order a, b, c (c arrived late but is older than b).
        val merged = Board.mergeWithHistory(emptyList(), listOf(entry(a), entry(b), entry(c)), emptyMap())
        val current = merged.entries.single()
        assertEquals(b, current.code)
        val history = merged.history.getValue(current.personKey)
        assertEquals(3, history.count)

        val items = BoardHistory.items(current, history)
        assertEquals(listOf("2026-11-18T12:30:00Z", "2026-11-18T11:15:00Z", "2026-11-18T10:00:00Z"), items.map { it.entry!!.t })
        assertEquals(listOf("H", "S", "T"), items.map { it.entry!!.state })
        assertEquals(listOf(true, false, false), items.map { it.isCurrent })
    }

    @Test
    fun decodesFieldsOfEachStoredCode() {
        val a = code(StatusState.H, "2026-11-18T12:30:00Z", listOf(Need.M, Need.W), geohash = "sxk9g3w")
        val current = entry(a)
        // History keeps codes upper-cased (Board.recordHistory); they must still decode.
        val items = BoardHistory.items(current, PersonHistory(1, listOf(a.uppercase())))
        val e = items.single().entry
        assertNotNull(e)
        assertEquals("WM", e!!.needs)
        assertEquals("sxk9g3w", e.geohash)
        assertEquals("2026-11-18T12:30:00Z", e.t)
        assertTrue(items.single().isCurrent)
    }

    @Test
    fun sameTimeKeepsLatestArrivalFirst() {
        val t = "2026-11-18T09:00:00Z"
        val first = code(StatusState.H, t)
        val second = code(StatusState.S, t)
        val items = BoardHistory.items(entry(first), PersonHistory(2, listOf(first, second)))
        assertEquals(listOf(second, first), items.map { it.code })
    }

    @Test
    fun missingHistoryFallsBackToCurrentCodeAndUndecodableGoesLast() {
        val a = code(StatusState.S, "2026-11-18T08:00:00Z")
        assertEquals(listOf(a), BoardHistory.items(entry(a), null).map { it.code })
        assertEquals(listOf(a), BoardHistory.items(entry(a), PersonHistory()).map { it.code })

        val broken = "I1|S|T2611180800|CZZ"
        val items = BoardHistory.items(entry(a), PersonHistory(2, listOf(broken, a, a)))
        assertEquals(listOf(a, broken), items.map { it.code })
        assertNull(items.last().entry)
        assertFalse(items.last().isCurrent)
    }

    @Test
    fun keepsAtMostTwentyAfterMerges() {
        var entries = emptyList<BoardEntry>()
        var hist = emptyMap<String, PersonHistory>()
        for (i in 0 until 25) {
            val c = code(StatusState.H, "2026-11-18T%02d:%02d:00Z".format(i / 2, (i % 2) * 30))
            val m = Board.mergeWithHistory(entries, listOf(entry(c)), hist)
            entries = m.entries
            hist = m.history
        }
        val current = entries.single()
        val items = BoardHistory.items(current, hist[current.personKey])
        assertEquals(HISTORY_MAX_CODES, items.size)
        assertEquals("2026-11-18T12:00:00Z", items.first().entry!!.t)
        assertTrue(items.first().isCurrent)
        assertEquals(items.map { it.entry!!.t }.sortedDescending(), items.map { it.entry!!.t })
    }
}
