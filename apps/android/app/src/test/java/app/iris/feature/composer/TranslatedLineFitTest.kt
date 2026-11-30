package app.iris.feature.composer

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** SMS budget fitting with an optional translated human line (PLAN 3 SMS budget, PRD 2 composer online column). */
class TranslatedLineFitTest {
    private val code = "I1|S|T2611181605|CAK"
    private val line = "Iyiyim."

    @Test
    fun shortTranslationFitsInFull() {
        val f = SmsText.bodyWithExtra(code, line, "I'm safe.")
        assertEquals(SmsText.ExtraFit.FULL, f.extra)
        assertEquals("$code Iyiyim. / I'm safe.", f.body)
        assertTrue(SmsText.septets(f.body) <= SmsText.BUDGET)
    }

    @Test
    fun noExtraIsTheExistingBody() {
        assertEquals(SmsText.Fitted(SmsText.body(code, line), SmsText.ExtraFit.NONE), SmsText.bodyWithExtra(code, line, null))
        assertEquals(SmsText.ExtraFit.NONE, SmsText.bodyWithExtra(code, line, " | ~ ").extra)
    }

    @Test
    fun longTranslationIsShortenedToTheBudget() {
        val f = SmsText.bodyWithExtra(code, line, "word ".repeat(60))
        assertEquals(SmsText.ExtraFit.SHORTENED, f.extra)
        assertTrue(f.body.endsWith("..."))
        assertTrue(f.body.startsWith("$code $line / "))
        assertTrue(SmsText.septets(f.body) <= SmsText.BUDGET)
        assertTrue(SmsText.isAscii(f.body))
    }

    @Test
    fun translationIsDroppedWhenTheLineAlreadyFillsTheSms() {
        val bigCode = "I1|H|P9|J9|B3|NWFMXCE|Gsxk9g3w|T2611181605|UAbcdefghijkl|CP5"
        val longLine = "Yardima ihtiyacim var. Yanimda 9 kisi. 9 yarali. Disaridayiz. Ihtiyac: su, yiyecek, ilac, barinak."
        val f = SmsText.bodyWithExtra(bigCode, longLine, "I need help.")
        assertEquals(SmsText.ExtraFit.DROPPED, f.extra)
        assertEquals(SmsText.body(bigCode, longLine), f.body)
        assertTrue(SmsText.septets(f.body) <= SmsText.BUDGET)
    }

    @Test
    fun translationIsDroppedWhenTooLittleRoomRemains() {
        // Leave room for fewer than MIN_EXTRA_CHARS after the separator.
        val pad = "x".repeat(SmsText.BUDGET - SmsText.septets(code) - 1 - 3 - 10)
        val f = SmsText.bodyWithExtra(code, pad, "this translation is much too long to fit")
        assertEquals(SmsText.ExtraFit.DROPPED, f.extra)
        assertEquals("$code $pad", f.body)
    }

    @Test
    fun theCodeIsNeverTouched() {
        val f = SmsText.bodyWithExtra(code, line, "Ben {iyiyim} | [tamam]")
        assertTrue(f.body.startsWith("$code "))
        assertEquals(1, Regex("""I1\|""").findAll(f.body).count())
        assertTrue(f.body.endsWith("/ Ben iyiyim tamam"))
    }

    @Test
    fun translatedLineIsAsciiFolded() {
        assertEquals("Ben iyiyim, annem yanimda.", SmsText.foldTranslatedLine("Ben iyiyim, annem yanımda.", "I'm safe."))
        assertEquals("Ez bas im.", SmsText.foldTranslatedLine("Ez baş im.", "Iyiyim."))
        // Non-Latin scripts do not survive folding: refuse instead of sending a stub.
        assertNull(SmsText.foldTranslatedLine("أنا بخير.", "Iyiyim."))
        assertNull(SmsText.foldTranslatedLine("Я в безопасности.", "Iyiyim."))
        // A translation may not bring in numbers the original line does not have.
        assertEquals("2 people with me.", SmsText.foldTranslatedLine("2 people with me.", "Yanimda 2 kisi."))
        assertNull(SmsText.foldTranslatedLine("3 people with me.", "Yanimda 2 kisi."))
        assertNull(SmsText.foldTranslatedLine("   ", "x"))
    }

    @Test
    fun foldedTranslationFitsWithRealHumanLine() {
        val v = CoreBridge.Validated(StatusLetter.T, 2, 1, 2, setOf(NeedLetter.E, NeedLetter.W), "sxk9g3w", "2026-11-18T16:05:00Z", "Ayse")
        val out = CoreBridge.validateAndEncode(CoreBridge.formJson(StatusForm(StatusLetter.S)), "2026-11-18T16:05:00Z", null) as CoreBridge.Outcome.Ok
        val tr = SmsText.humanLine(out.fields, SmsText.LineLang.TR)
        val folded = SmsText.foldTranslatedLine("Ich bin in Sicherheit.", tr)!!
        val f = SmsText.bodyWithExtra(out.code, tr, folded)
        assertEquals(SmsText.ExtraFit.FULL, f.extra)
        assertEquals("${out.code} Iyiyim. / Ich bin in Sicherheit.", f.body)
        // A long human line plus translation never exceeds one SMS.
        val longTr = SmsText.humanLine(v, SmsText.LineLang.TR)
        val g = SmsText.bodyWithExtra("I1|T|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CX7", longTr, SmsText.humanLine(v, SmsText.LineLang.EN))
        assertTrue(SmsText.septets(g.body) <= SmsText.BUDGET)
    }
}
