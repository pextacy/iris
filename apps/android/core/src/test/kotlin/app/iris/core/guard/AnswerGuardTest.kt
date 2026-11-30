package app.iris.core.guard

import app.iris.core.TestSpec
import app.iris.core.retrieval.Bm25
import app.iris.core.retrieval.Lang
import app.iris.core.retrieval.Passage
import app.iris.core.retrieval.RetrievalHit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AnswerGuardTest {
    private val p1 = Passage("p1", "s", "Gas", "If you smell gas, open the windows and leave the building immediately.")
    private val p2 = Passage("p2", "s", "Water", "Store at least one gallon of water per person per day.")
    private val hits = listOf(RetrievalHit(p1, 3.0), RetrievalHit(p2, 2.0), RetrievalHit(p1, 1.0))

    @Test
    fun exactQuoteOfAtLeast20CharsPasses() {
        val r = AnswerGuard.guardAnswer("The guide says: open the windows and leave the building.", hits)
        assertTrue(r.quoted)
        assertEquals("The guide says: open the windows and leave the building.", r.answer)
        assertEquals(listOf("p1"), r.quotedPassageIds)
        assertEquals(listOf("p1", "p2"), r.fallbackPassages.map { it.id })
    }

    @Test
    fun paraphraseFailsAndFallsBackToPassages() {
        val r = AnswerGuard.guardAnswer("Ventilate your home and exit right away.", hits)
        assertFalse(r.quoted)
        assertNull(r.answer)
        assertEquals(listOf("p1", "p2"), r.fallbackPassages.map { it.id })
    }

    @Test
    fun quoteShorterThan20CharsFails() {
        // "open the windows" is 16 chars
        val r = AnswerGuard.guardAnswer("Please open the windows now.", hits)
        assertFalse(r.quoted)
    }

    @Test
    fun exactly20CharsPassesAnd19Fails() {
        val p = Passage("x", "s", "", "abcdefghijklmnopqrst and more text here")
        val h = listOf(RetrievalHit(p, 1.0))
        assertTrue(AnswerGuard.guardAnswer("zz abcdefghijklmnopqrst zz", h).quoted)
        assertFalse(AnswerGuard.guardAnswer("zz abcdefghijklmnopqrs zz", h).quoted)
    }

    @Test
    fun whitespaceDifferencesAreTolerated() {
        val r = AnswerGuard.guardAnswer("open   the\nwindows and leave\tthe building", hits)
        assertTrue(r.quoted)
    }

    @Test
    fun punctuationOnlyWindowsDoNotCount() {
        val p = Passage("x", "s", "", "......................... dots")
        val r = AnswerGuard.guardAnswer("..........................", listOf(RetrievalHit(p, 1.0)))
        assertFalse(r.quoted)
    }

    @Test
    fun caseMattersForExactQuote() {
        assertFalse(AnswerGuard.guardAnswer("OPEN THE WINDOWS AND LEAVE THE BUILDING", hits).quoted)
    }

    @Test
    fun minQuoteCanOnlyBeRaised() {
        val a = "open the windows and leave"
        assertTrue(AnswerGuard.guardAnswer(a, hits, minQuote = 5).quoted)
        assertFalse(AnswerGuard.guardAnswer(a, hits, minQuote = 40).quoted)
    }

    @Test
    fun notInGuideMessage() {
        assertEquals("Bu rehberde yok — 112'yi arayın", AnswerGuard.notInGuide(Lang.TR))
        assertEquals("Not in the guide — call 112", AnswerGuard.notInGuide(Lang.EN))
        val r = AnswerGuard.guardAnswer("  Not in the guide —  call 112 ", hits)
        assertEquals("Not in the guide — call 112", r.answer)
        assertFalse(r.quoted)
        assertTrue(AnswerGuard.isNotInGuide("Bu rehberde yok — 112'yi arayın"))
        assertFalse(AnswerGuard.isNotInGuide("Bu rehberde yok"))
    }

    @Test
    fun noHitsOrEmptyAnswer() {
        val none = AnswerGuard.guardAnswer("open the windows and leave the building", emptyList())
        assertNull(none.answer)
        assertTrue(none.fallbackPassages.isEmpty())
        val empty = AnswerGuard.guardAnswer("   ", hits)
        assertNull(empty.answer)
        assertEquals(2, empty.fallbackPassages.size)
        assertNull(AnswerGuard.guardAnswer(null, hits).answer)
    }

    @Test
    fun realPackQuoteEndToEnd() {
        val pack = TestSpec.pack("tr")
        val idx = Bm25.buildIndex(pack)
        val found = Bm25.search(idx, "gaz kokusu")
        assertTrue(found.isNotEmpty())
        val sentence = found.first().passage.text.take(60)
        assertTrue(AnswerGuard.guardAnswer("Rehbere göre: $sentence", found).quoted)
        assertFalse(AnswerGuard.guardAnswer("Hemen pencereleri kapatın ve içeride bekleyin, sorun olmaz.", found).quoted)
    }

    @Test
    fun collapseWhitespace() {
        assertEquals("a b c", AnswerGuard.collapseWhitespace("  a\n\n b c ﻿"))
    }
}
