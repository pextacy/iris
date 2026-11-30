package app.iris.core.retrieval

import app.iris.core.TestSpec
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.ln

class RetrievalTest {
    private val tr = TestSpec.pack("tr")
    private val en = TestSpec.pack("en")
    private val trIndex = Bm25.buildIndex(tr)
    private val enIndex = Bm25.buildIndex(en)

    private fun ids(index: Bm25Index, q: String, k: Int = 3) = Bm25.search(index, q, k).map { it.passage.id }

    // ------------------------------------------------------------------ packs

    @Test
    fun packsAreWellFormed() {
        for ((lang, pack) in listOf("tr" to tr, "en" to en)) {
            assertEquals(lang, pack.lang)
            assertTrue(pack.passages.size >= 20)
            val sourceIds = pack.sources.map { it.id }.toSet()
            val passageIds = mutableSetOf<String>()
            for (p in pack.passages) {
                assertTrue("dup ${p.id}", passageIds.add(p.id))
                assertTrue("${p.id} sourceId ${p.sourceId}", p.sourceId in sourceIds)
                assertTrue("${p.id} too long: ${p.text.length}", p.text.length <= 600)
                assertTrue(p.text.isNotBlank())
                assertNotNull(pack.sourceFor(p))
            }
            for (s in pack.sources) assertTrue(s.url.startsWith("https://"))
        }
    }

    @Test
    fun packVersionMatchesRemoteConfigDefault() {
        val rc = Json.parseToJsonElement(File(TestSpec.specDir, "remote-config.json").readText()).jsonObject
        assertEquals(rc.getValue("guides_version").jsonPrimitive.content, tr.version)
        assertEquals(tr.version, en.version)
        assertEquals(Bm25.DEFAULT_TOP_K, rc.getValue("retrieval_top_k").jsonPrimitive.content.toInt())
        assertEquals(Bm25.DEFAULT_THRESHOLD, rc.getValue("retrieval_threshold").jsonPrimitive.content.toDouble(), 0.0)
        assertEquals(Bm25.DEFAULT_MIN_MATCHED_TERMS, rc.getValue("retrieval_min_matched_terms").jsonPrimitive.content.toInt())
        assertEquals(Bm25.DEFAULT_MIN_COVERAGE, rc.getValue("retrieval_min_coverage").jsonPrimitive.content.toDouble(), 0.0)
    }

    @Test
    fun badPackTextIsNull() {
        assertEquals(null, GuidePack.parseOrNull(null))
        assertEquals(null, GuidePack.parseOrNull(""))
        assertEquals(null, GuidePack.parseOrNull("{not json"))
        assertEquals(null, GuidePack.parseOrNull("""{"version":"1"}"""))
    }

    // ------------------------------------------------------------------ text

    @Test
    fun turkishAwareNormalisation() {
        assertEquals(listOf("istanbul", "da", "gaz", "kokusu"), SearchText.rawTokens("İstanbul'da GAZ kokusu!"))
        assertEquals(listOf("cok", "agir", "yarali", "isik"), SearchText.rawTokens("Çok AĞIR yaralı, ışık?"))
        assertEquals(listOf("cafe", "naive"), SearchText.rawTokens("café naïve"))
        assertEquals(listOf("a", "b"), SearchText.rawTokens("a😀b"))
        assertEquals(" ", SearchText.normalizeForSearch("😀"))
    }

    @Test
    fun stopwordsAndStemming() {
        assertTrue(SearchText.isStopword("ne", Lang.TR))
        assertFalse(SearchText.isStopword("ne", Lang.EN))
        assertTrue(SearchText.isStopword("the", null))
        assertEquals("yangi", SearchText.stem("yangin", Lang.TR))
        assertEquals("su", SearchText.stem("su", Lang.TR))
        assertEquals("injury", SearchText.stem("injuries", Lang.EN))
        assertEquals("trap", SearchText.stem("trapped", Lang.EN))
        assertEquals("box", SearchText.stem("boxes", Lang.EN))
        assertEquals("gas", SearchText.stem("gas", Lang.EN))
        assertEquals("112", SearchText.stem("112", Lang.TR))
        assertEquals(listOf("gaz", "kokus"), Bm25.analyze("Gaz kokusu var mı ne yapmalıyım?", Lang.TR).filter { it != "var" })
    }

    // ------------------------------------------------------------------ BM25

    @Test
    fun bm25FormulaOnTinyCorpus() {
        val ps = listOf(
            Passage("a", "s", "", "water water food"),
            Passage("b", "s", "", "food shelter"),
            Passage("c", "s", "", "charging"),
        )
        val idx = Bm25.buildIndex(ps, Lang.EN)
        val hits = Bm25.search(idx, "water", topK = 3, threshold = 0.0)
        assertEquals(listOf("a"), hits.map { it.passage.id })
        val n = 3.0; val df = 1.0; val f = 2.0; val dl = 3.0; val avgdl = (3 + 2 + 1) / 3.0
        val idf = ln(1 + (n - df + 0.5) / (df + 0.5))
        val expected = idf * f * (Bm25.K1 + 1) / (f + Bm25.K1 * (1 - Bm25.B + Bm25.B * dl / avgdl))
        assertEquals(expected, hits.single().score, 1e-12)
        assertEquals(listOf("water"), hits.single().matchedTerms)
    }

    @Test
    fun repeatedQueryTermsCountOnce() {
        val a = Bm25.search(enIndex, "gas", 3, 0.0).map { it.score }
        val b = Bm25.search(enIndex, "gas gas gas", 3, 0.0).map { it.score }
        assertEquals(a, b)
    }

    @Test
    fun topKAndThreshold() {
        assertEquals(3, Bm25.search(enIndex, "earthquake fire gas water injury", null, 0.0).size)
        assertEquals(1, Bm25.search(enIndex, "earthquake fire gas water injury", 1, 0.0).size)
        assertTrue(Bm25.search(enIndex, "earthquake", 0, 0.0).isEmpty())
        assertTrue(Bm25.search(enIndex, "gas", 3, 1000.0).isEmpty())
        assertEquals(Bm25.search(enIndex, "gas", 3, 0.0), Bm25.search(enIndex, "gas", Double.NaN, 0.0))
        val hits = Bm25.search(enIndex, "smell gas leak", 3, 0.0)
        assertEquals(hits.sortedByDescending { it.score }, hits)
        for (h in Bm25.search(enIndex, "smell gas leak")) assertTrue(h.score >= Bm25.DEFAULT_THRESHOLD)
    }

    @Test
    fun emptyOrStopwordOnlyQueriesReturnNothing() {
        assertTrue(Bm25.search(enIndex, "").isEmpty())
        assertTrue(Bm25.search(enIndex, "what should I do?").isEmpty())
        assertTrue(Bm25.search(trIndex, "ne yapmalıyım?").isEmpty())
        assertTrue(Bm25.search(trIndex, "Bitcoin fiyatı nedir?").isEmpty())
        assertTrue(SearchText.isStopword("nedir", Lang.TR))
        assertTrue(Bm25.search(enIndex, "xyzzy plugh").isEmpty())
        assertTrue(Bm25.search(Bm25.buildIndex(emptyList<Passage>()), "gas").isEmpty())
    }

    @Test
    fun englishQueriesFindRelevantPassages() {
        assertTrue(ids(enIndex, "I smell gas").any { it in setOf("en-cdc-008", "en-ready-018", "en-ready-019", "en-ready-020") })
        assertTrue(ids(enIndex, "I am trapped under debris").any { it in setOf("en-ready-010", "en-cdc-004") })
        assertTrue(ids(enIndex, "drop cover hold on").any { it.startsWith("en-ready-00") })
        assertTrue(ids(enIndex, "how do I clean a wound").any { it in setOf("en-cdc-005", "en-cdc-017", "en-cdc-018", "en-cdc-019") })
    }

    @Test
    fun turkishQueriesFindRelevantPassages() {
        assertTrue(ids(trIndex, "Gaz kokusu alıyorum ne yapmalıyım?").any { it in setOf("tr-afad-026", "tr-afad-027", "tr-kizilay-001") })
        assertTrue(ids(trIndex, "enkaz altında kaldım").any { it in setOf("tr-afad-033", "tr-afad-034", "tr-afad-035") })
        assertTrue(ids(trIndex, "kanama nasıl durdurulur").any { it.startsWith("tr-kizilay-") })
        assertTrue(ids(trIndex, "DEPREM CANTASINA NE KOYMALIYIM").any { it.startsWith("tr-afad-03") || it.startsWith("tr-afad-04") })
        assertTrue(ids(trIndex, "toplanma alanı").any { it in setOf("tr-afad-050", "tr-afad-051", "tr-afad-052", "tr-afad-023") })
    }

    @Test
    fun hitsCarrySourceAttribution() {
        val h = Bm25.search(trIndex, "gaz kokusu").first()
        assertNotNull(h.source)
        assertEquals(h.passage.sourceId, h.source!!.id)
        assertTrue(h.matchedTerms.isNotEmpty())
    }

    @Test
    fun deterministicOrderingOnTies() {
        val ps = listOf(Passage("b", "s", "", "gas"), Passage("a", "s", "", "gas"), Passage("c", "s", "", "other"))
        val idx = Bm25.buildIndex(ps, Lang.EN)
        assertEquals(listOf("a", "b"), Bm25.search(idx, "gas", 3, 0.0).map { it.passage.id })
    }

    // ------------------------------------------------------------------ relevance guard corpus

    /*
     * Same lists (queries and expected hit ids) as tests/retrieval.test.ts and
     * apps/ios/IrisCore/Tests/IrisCoreTests/RetrievalTests.swift: all three platforms must return identical hits.
     */
    private val onTopic: List<Triple<String, String, List<String>>> = listOf(
        Triple("tr", "Gaz kokusu alırsam ne yapmalıyım?", listOf("tr-afad-026", "tr-afad-027", "tr-kizilay-001")),
        Triple("tr", "Evde gaz kokusu var", listOf("tr-afad-026", "tr-afad-027", "tr-kizilay-001")),
        Triple("tr", "Enkaz altında mahsur kaldım ne yapmalıyım", listOf("tr-afad-034", "tr-afad-033", "tr-afad-035")),
        Triple("tr", "Göçük altında kaldım", listOf("tr-afad-034", "tr-afad-033", "tr-afad-035")),
        Triple("tr", "Artçı depremler olacak mı?", listOf("tr-afad-036")),
        Triple("tr", "Artçı sarsıntı", listOf("tr-afad-036", "tr-afad-003", "tr-afad-017")),
        Triple("tr", "Deprem çantasına ne koymalıyım?", listOf("tr-afad-044", "tr-afad-037", "tr-afad-038")),
        Triple("tr", "Deprem çantası nerede durmalı", listOf("tr-afad-038", "tr-afad-012", "tr-afad-037")),
        Triple("tr", "Kanama nasıl durdurulur?", listOf("tr-kizilay-012", "tr-kizilay-007", "tr-kizilay-009")),
        Triple("tr", "Yaralının kanaması durmuyor", listOf("tr-kizilay-008", "tr-kizilay-012", "tr-kizilay-007")),
        Triple("tr", "Burun kanaması", listOf("tr-kizilay-013", "tr-kizilay-006", "tr-kizilay-005")),
        Triple("tr", "Turnike ne zaman uygulanır", listOf("tr-kizilay-007", "tr-kizilay-005", "tr-afad-047")),
        Triple("tr", "Kırık kemik ilk yardım", listOf("tr-kizilay-011", "tr-kizilay-008", "tr-kizilay-006")),
        Triple("tr", "Şok belirtileri", listOf("tr-kizilay-009", "tr-kizilay-010", "tr-afad-048")),
        Triple("tr", "Deprem anında araç kullanıyorsam", listOf("tr-afad-012", "tr-afad-013", "tr-afad-023")),
        Triple("tr", "Toplanma alanı nedir", listOf("tr-afad-023", "tr-afad-051", "tr-afad-050")),
        Triple("tr", "Yangın anında ne yapmalıyım", listOf("tr-afad-028", "tr-afad-029", "tr-afad-030")),
        Triple("tr", "Kıyafetim tutuşursa", listOf("tr-afad-030", "tr-afad-033")),
        Triple("tr", "Yangın söndürme tüpü nasıl kullanılır", listOf("tr-afad-031", "tr-afad-004", "tr-afad-028")),
        Triple("tr", "Telefonla aramak yerine SMS", listOf("tr-afad-053", "tr-afad-056", "tr-afad-033")),
        Triple("tr", "Aile afet planı nasıl hazırlanır", listOf("tr-afad-047", "tr-afad-045", "tr-afad-048")),
        Triple("tr", "Çök kapan tutun", listOf("tr-afad-049", "tr-afad-008", "tr-afad-001")),
        Triple("tr", "Asansördeyken deprem olursa", listOf("tr-afad-006", "tr-afad-004", "tr-afad-008")),
        Triple("tr", "Binayı ne zaman terk etmeliyim", listOf("tr-afad-017", "tr-afad-026", "tr-afad-027")),
        Triple("tr", "Eşyaları sabitlemek", listOf("tr-afad-058", "tr-afad-001", "tr-afad-006")),
        Triple("tr", "Metrodayken deprem", listOf("tr-afad-015")),
        Triple("tr", "Yanık tedavisi", listOf("tr-afad-030", "tr-afad-029")),
        Triple("tr", "DEPREM CANTASINA NE KOYMALIYIM", listOf("tr-afad-044", "tr-afad-037", "tr-afad-038")),
        Triple("tr", "Deprem sırasında bina içindeysem ne yapmalıyım?", listOf("tr-afad-001", "tr-afad-002", "tr-afad-010")),
        Triple("tr", "burun kanaması nasıl durdurulur", listOf("tr-kizilay-013", "tr-kizilay-012", "tr-kizilay-007")),
        Triple("en", "What should I do if I smell gas?", listOf("en-ready-019", "en-cdc-008", "en-ready-020")),
        Triple("en", "gas leak", listOf("en-cdc-008", "en-ready-018", "en-cdc-001")),
        Triple("en", "I am trapped under rubble", listOf("en-ready-010", "en-cdc-004", "en-cdc-019")),
        Triple("en", "trapped under debris", listOf("en-ready-010", "en-ready-014", "en-cdc-004")),
        Triple("en", "Will there be aftershocks?", listOf("en-ready-009", "en-cdc-002")),
        Triple("en", "aftershock", listOf("en-ready-009", "en-cdc-002")),
        Triple("en", "What goes in a go bag?", listOf("en-ready-042", "en-ready-040")),
        Triple("en", "emergency kit checklist", listOf("en-ready-038", "en-ready-046", "en-ready-044")),
        Triple("en", "How do I stop bleeding?", listOf("en-cdc-018", "en-cdc-017", "en-ready-029")),
        Triple("en", "first aid bleeding", listOf("en-cdc-017", "en-cdc-018", "en-ready-023")),
        Triple("en", "How to clean a wound", listOf("en-cdc-018", "en-cdc-020", "en-cdc-019")),
        Triple("en", "drop cover hold on", listOf("en-ready-003", "en-ready-005", "en-ready-009")),
        Triple("en", "I use a wheelchair, what do I do in an earthquake", listOf("en-ready-007", "en-ready-010", "en-ready-013")),
        Triple("en", "tsunami warning after earthquake", listOf("en-cdc-003", "en-ready-011", "en-cdc-002")),
        Triple("en", "carbon monoxide generator", listOf("en-cdc-010", "en-ready-051", "en-ready-033")),
        Triple("en", "Is tap water safe to drink after an earthquake?", listOf("en-cdc-013", "en-ready-021", "en-cdc-001")),
        Triple("en", "how to shut off the gas", listOf("en-ready-020", "en-ready-018", "en-ready-022")),
        Triple("en", "my clothes are on fire", listOf("en-ready-029", "en-ready-025", "en-ready-024")),
        Triple("en", "text or call after disaster", listOf("en-ready-013", "en-ready-048", "en-cdc-006")),
        Triple("en", "signs of sepsis", listOf("en-cdc-022", "en-ready-015", "en-cdc-003")),
        Triple("en", "power line down", listOf("en-ready-008", "en-cdc-015", "en-cdc-001")),
        Triple("en", "is food in the fridge safe after power outage", listOf("en-cdc-012", "en-ready-052", "en-ready-013")),
        Triple("en", "how to use fire extinguisher", listOf("en-ready-024", "en-cdc-009", "en-ready-042")),
        Triple("en", "family emergency plan", listOf("en-ready-046", "en-ready-016", "en-ready-045")),
        Triple("en", "Is my building safe to enter", listOf("en-cdc-014", "en-ready-008", "en-ready-031")),
        Triple("en", "Are there aftershocks after an earthquake", listOf("en-cdc-002", "en-ready-009", "en-cdc-001")),
        Triple("en", "should I go into a damaged building", listOf("en-ready-008", "en-cdc-014", "en-cdc-001")),
        Triple("en", "wheelchair during earthquake", listOf("en-ready-007", "en-ready-015", "en-ready-001")),
        Triple("en", "I am hurt", listOf("en-cdc-005", "en-ready-012")),
    )
    private val offTopic: List<Pair<String, String>> = listOf(
        "tr" to "Yarın hava nasıl olacak?",
        "tr" to "Bitcoin fiyatı",
        "tr" to "Bitcoin fiyatı nedir?",
        "tr" to "Futbol maçı skoru",
        "tr" to "Ankara'da kebap nerede yenir",
        "tr" to "Dolar kuru kaç lira",
        "tr" to "En iyi pizza tarifi",
        "tr" to "Galatasaray maçı ne zaman",
        "tr" to "Sınav sonuçları açıklandı mı",
        "tr" to "İstanbul'da kira fiyatları",
        "tr" to "Bugün hangi film var",
        "tr" to "Seçim sonuçları",
        "tr" to "Telefonumun şarjı neden çabuk bitiyor",
        "tr" to "Araba lastiği nasıl değiştirilir",
        "tr" to "Kahve nasıl demlenir",
        "tr" to "Yeni iPhone ne zaman çıkacak",
        "tr" to "Aşk şiiri yaz",
        "tr" to "Matematik ödevi",
        "tr" to "Kedi maması önerisi",
        "en" to "best pizza recipe",
        "en" to "bitcoin price",
        "en" to "What is the capital of France?",
        "en" to "Will it rain tomorrow?",
        "en" to "football score last night",
        "en" to "how to bake bread",
        "en" to "stock market today",
        "en" to "write me a poem",
        "en" to "who won the election",
        "en" to "best phone to buy",
        "en" to "how to change a car tire",
        "en" to "movie times tonight",
        "en" to "translate hello to spanish",
        "en" to "how to lose weight fast",
        "en" to "cheap flights to paris",
        "en" to "fix my wifi router",
        "en" to "dog food recommendation",
        "en" to "learn python programming",
        "en" to "best coffee shop nearby",
    )

    private fun indexFor(lang: String) = if (lang == "tr") trIndex else enIndex

    @Test
    fun corpusIsLargeEnough() {
        assertTrue(onTopic.size >= 30)
        assertTrue(offTopic.size >= 20)
    }

    @Test
    fun onTopicCorpusHitsTheSamePassagesAsWebAndIos() {
        for ((lang, q, expected) in onTopic) {
            val idx = indexFor(lang)
            val hits = Bm25.search(idx, q, 3, 1.5, 2, 0.5)
            assertEquals("$lang: $q", expected, hits.map { it.passage.id })
            assertEquals("$lang defaults: $q", expected, Bm25.search(idx, q).map { it.passage.id })
            for (h in hits) assertTrue(h.score >= 1.5)
        }
    }

    @Test
    fun offTopicCorpusIsNotInTheGuide() {
        for ((lang, q) in offTopic) {
            val idx = indexFor(lang)
            assertTrue("$lang: $q", Bm25.search(idx, q).isEmpty())
            assertTrue("$lang threshold 0: $q", Bm25.search(idx, q, 3, 0.0).isEmpty())
        }
    }

    @Test
    fun guardRejectsStrayWordMatches() {
        assertTrue(Bm25.search(trIndex, "Yarın hava nasıl olacak?", minMatchedTerms = 1).isNotEmpty())
        assertTrue(Bm25.search(enIndex, "best pizza recipe", minMatchedTerms = 1).isNotEmpty())
        assertTrue(Bm25.search(trIndex, "Yarın hava nasıl olacak?").isEmpty())
        assertTrue(Bm25.search(enIndex, "best pizza recipe").isEmpty())
        assertTrue(Bm25.search(trIndex, "Bitcoin fiyatı").isEmpty())
    }

    @Test
    fun relevanceGuardRule() {
        // (matchedCount, queryTermCount, matchedIdf, queryIdf, minMatched, minCoverage), same cases as web/iOS.
        assertTrue(Bm25.passesRelevanceGuard(2, 6, 1.0, 10.0))
        assertTrue(Bm25.passesRelevanceGuard(1, 1, 1.0, 1.0))
        assertTrue(Bm25.passesRelevanceGuard(1, 2, 1.0, 9.0))
        assertFalse(Bm25.passesRelevanceGuard(1, 3, 1.0, 3.0))
        assertTrue(Bm25.passesRelevanceGuard(1, 3, 4.0, 7.0))
        assertFalse(Bm25.passesRelevanceGuard(1, 3, 4.0, 0.0))
        assertFalse(Bm25.passesRelevanceGuard(0, 0, 0.0, 0.0))
        assertFalse(Bm25.passesRelevanceGuard(0, 3, 0.0, 3.0, 0, 0.0))
        assertTrue(Bm25.passesRelevanceGuard(1, 3, 1.0, 3.0, 1, 1.0))
        assertFalse(Bm25.passesRelevanceGuard(2, 4, 2.0, 4.0, 3, 0.75))
        assertTrue(Bm25.passesRelevanceGuard(3, 4, 3.0, 4.0, 3, 0.75))

        val wheel = Bm25.search(enIndex, "wheelchair during earthquake").first { it.passage.id == "en-ready-007" }
        assertEquals(listOf("wheelchair"), wheel.matchedTerms)
        assertEquals(ln(1 + (en.passages.size + 0.5) / 0.5), Bm25.unknownTermIdf(enIndex), 1e-12)

        val q = "I am trapped under rubble"
        assertTrue(Bm25.search(enIndex, q).isNotEmpty())
        assertTrue(Bm25.search(enIndex, q, minCoverage = 0.51).isEmpty())
        assertEquals(Bm25.search(enIndex, q), Bm25.search(enIndex, q, minMatchedTerms = Double.NaN, minCoverage = Double.NaN))
        assertTrue(Bm25.search(enIndex, "gas leak", minMatchedTerms = 3, minCoverage = 1.0).isNotEmpty())
        assertTrue(Bm25.search(trIndex, "Evde gaz kokusu var", minMatchedTerms = 3, minCoverage = 1.0).isEmpty())

        assertEquals(listOf("trap", "rubble"), Bm25.analyze(q, Lang.EN))
        assertEquals(listOf("bag"), Bm25.analyze("What goes in a go bag?", Lang.EN))
        assertEquals(listOf("turni", "uygul"), Bm25.analyze("Turnike ne zaman uygulanır, var mı?", Lang.TR))
        assertEquals(listOf("yarin", "hava", "olaca"), Bm25.analyze("Yarın hava nasıl olacak?", Lang.TR))
    }

    @Test
    fun langFromCode() {
        assertEquals(Lang.TR, Lang.fromCode("tr-TR"))
        assertEquals(Lang.EN, Lang.fromCode(" EN_us "))
        assertEquals(null, Lang.fromCode("de"))
        assertEquals(null, Lang.fromCode(null))
    }
}
