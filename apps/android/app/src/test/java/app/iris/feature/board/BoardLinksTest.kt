package app.iris.feature.board

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BoardLinksTest {
    private val code = "I1|H|P2|J1|B2|NWE|Gsxk9g3w|T2611181605|UAyse|CKT"
    private val familyId = "AbCdEfGhIjKlMnOpQrSt"

    @Test
    fun boardCodeLinkRoundTrips() {
        val link = BoardLinks.boardCodeLink(code)
        assertEquals("iris://board?code=I1%7CH%7CP2%7CJ1%7CB2%7CNWE%7CGsxk9g3w%7CT2611181605%7CUAyse%7CCKT", link)
        assertEquals(IrisLink.StatusText(code, fromQr = true), BoardLinks.parse(link))
    }

    @Test
    fun rawPipesAndSchemeCaseAccepted() {
        assertEquals(IrisLink.StatusText(code, fromQr = true), BoardLinks.parse("IRIS://board?code=$code"))
    }

    @Test
    fun textParamIsPercentDecodedAndPlusKept() {
        val parsed = BoardLinks.parse("iris://board?text=Ayse%3A%20I1%7CS%7CT2611181605%7CCAK%20a+b")
        assertEquals(IrisLink.StatusText("Ayse: I1|S|T2611181605|CAK a+b", fromQr = false), parsed)
    }

    @Test
    fun paramPriorityMatchesIos() {
        // iOS reads text, code, s, body in that order.
        assertEquals(IrisLink.StatusText("one", fromQr = false), BoardLinks.parse("iris://board?code=two&text=one"))
        assertEquals(IrisLink.StatusText("three", fromQr = false), BoardLinks.parse("iris://board?s=three"))
        assertEquals(IrisLink.StatusText("four", fromQr = false), BoardLinks.parse("iris://board?body=four"))
        assertEquals(IrisLink.StatusText("two", fromQr = true), BoardLinks.parse("iris://board?text=&code=two"))
    }

    @Test
    fun statusPathForm() {
        assertEquals(IrisLink.StatusText(code, fromQr = false), BoardLinks.parse("iris://status/" + code.replace("|", "%7C")))
        assertEquals(IrisLink.StatusText(code, fromQr = false), BoardLinks.parse("iris://$code"))
    }

    @Test
    fun familyLink() {
        assertEquals(IrisLink.Family(familyId), BoardLinks.parse("iris://family?family=$familyId"))
        assertEquals(IrisLink.Family(familyId), BoardLinks.parse(BoardLinks.familyLink(familyId)))
        assertEquals(IrisLink.Family(familyId), BoardLinks.parse("iris://family/$familyId"))
        assertEquals(IrisLink.Family(familyId), BoardLinks.parse("iris://FAMILY?family=%20$familyId%20#x"))
        // Too short to be an invite id.
        assertNull(BoardLinks.parse("iris://family?family=abc"))
        assertNull(BoardLinks.parse("iris://family"))
    }

    @Test
    fun rejectsOtherSchemesAndEmptyLinks() {
        assertNull(BoardLinks.parse(null))
        assertNull(BoardLinks.parse(""))
        assertNull(BoardLinks.parse("https://board?code=$code"))
        assertNull(BoardLinks.parse("irisx://board?code=$code"))
        assertNull(BoardLinks.parse("iris://board"))
        assertNull(BoardLinks.parse("iris://board?code="))
        assertNull(BoardLinks.parse("iris://"))
    }

    @Test
    fun longTextIsClipped() {
        val parsed = BoardLinks.parse("iris://board?text=" + "a".repeat(5000)) as IrisLink.StatusText
        assertEquals(BoardLinks.MAX_TEXT, parsed.text.length)
    }

    @Test
    fun malformedEscapesKept() {
        assertEquals("100%", BoardLinks.percentDecode("100%"))
        assertEquals("%zz", BoardLinks.percentDecode("%zz"))
        assertEquals("ş", BoardLinks.percentDecode("%C5%9F"))
        assertEquals("%C5%9F", BoardLinks.percentEncode("ş"))
    }

    @Test
    fun handOffOnlyMatchesTheOfferedText() {
        val link = IrisLink.Family(familyId)
        val shared = BoardLinks.offer(link)
        assertEquals("IRIS-FAMILY:$familyId", shared)
        assertTrue(BoardRepository.extractFamilyId(shared) == familyId)
        assertEquals(link, BoardLinks.take(shared))
        assertNull("consumed", BoardLinks.take(shared))

        BoardLinks.offer(IrisLink.StatusText(code, fromQr = true))
        assertNull("a different shared text is not treated as the link", BoardLinks.take("some SMS"))
        assertNull(BoardLinks.take(code))
    }
}
