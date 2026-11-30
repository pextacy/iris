package app.iris.feature.guide

import app.iris.AppContainer
import app.iris.SpecFiles
import app.iris.core.guard.AnswerGuard
import app.iris.core.retrieval.Lang
import app.iris.firebase.Ai
import app.iris.firebase.AiResult
import app.iris.firebase.AiSource
import app.iris.firebase.AiTask
import app.iris.firebase.IrisConfig
import app.iris.firebase.RemoteConfigRepo
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File

@OptIn(ExperimentalCoroutinesApi::class)
class GuideViewModelTest {

    private val guidesDir = File(SpecFiles.specDir.parentFile, "guides")
    private lateinit var ai: Ai
    private lateinit var config: MutableStateFlow<IrisConfig>
    private lateinit var container: AppContainer

    /** Passage en-ready-002 in guides/en/pack.json. */
    private val carQuestion = "What should I do in a car during an earthquake?"
    private val carQuote = "If you are in a car, pull over and stop. Set your parking brake."

    @Before
    fun setUp() {
        Dispatchers.setMain(Dispatchers.Unconfined)
        ai = mockk()
        every { ai.anyAiLikely() } returns true
        config = MutableStateFlow(IrisConfig.fromMap(emptyMap()))
        val rc = mockk<RemoteConfigRepo>()
        every { rc.config } returns config
        container = mockk()
        every { container.ai } returns ai
        every { container.remoteConfig } returns rc
        every { container.readPrompt(any()) } answers { SpecFiles.prompt(firstArg()) }
        every { container.readGuidePack(any()) } answers {
            File(guidesDir, "${firstArg<String>()}/pack.json").takeIf { it.isFile }?.readText()
        }
    }

    @After
    fun tearDown() {
        Dispatchers.resetMain()
    }

    private fun modelReplies(json: String, source: AiSource = AiSource.ON_DEVICE) {
        coEvery { ai.generateOrNull(any(), any(), any(), any()) } returns AiResult(json, source)
    }

    private fun reply(answer: String, ids: List<String>, inGuide: Boolean = true): String =
        """{"answer":${kotlinx.serialization.json.JsonPrimitive(answer)},"passage_ids":[${ids.joinToString(",") { "\"$it\"" }}],"in_guide":$inGuide}"""

    private fun ask(question: String, lang: Lang = Lang.EN): AskResult = runBlocking {
        val vm = GuideViewModel(container, lang)
        withTimeout(20_000) { vm.state.first { it.pack !is PackState.Loading } }
        assertTrue("pack ready", vm.state.value.pack is PackState.Ready)
        vm.setQuestion(question)
        vm.ask()
        withTimeout(20_000) {
            vm.state.first { s ->
                val r = s.result
                r != null && !(r is AskResult.Found && r.answer is AnswerState.Generating)
            }
        }.result!!
    }

    // ---------------------------------------------------------------- not in the guide

    @Test
    fun outOfGuideQuestionGivesNotInGuideWithoutModel() {
        modelReplies(reply("Bake at 220 C for 40 minutes.", emptyList()))
        val r = ask("How do I bake sourdough bread with rye flour?")
        assertTrue(r.toString(), r is AskResult.NotInGuide)
        assertEquals(Lang.EN, r.lang)
        assertEquals("Not in the guide — call 112", AnswerGuard.notInGuide(r.lang))
        coVerify(exactly = 0) { ai.generateOrNull(any(), any(), any(), any()) }
    }

    @Test
    fun turkishOutOfGuideUsesTurkishPack() {
        modelReplies(reply("x", emptyList()))
        val r = ask("Ekşi mayalı ekmek nasıl pişirilir?", Lang.TR)
        assertTrue(r.toString(), r is AskResult.NotInGuide)
        assertEquals("Bu rehberde yok — 112'yi arayın", AnswerGuard.notInGuide(r.lang))
    }

    @Test
    fun modelSayingNotInGuideFallsBackToPassages() {
        modelReplies(reply(AnswerGuard.NOT_IN_GUIDE_EN, emptyList(), inGuide = false))
        val r = ask(carQuestion) as AskResult.Found
        assertTrue(r.hits.isNotEmpty())
        assertEquals(FallbackReason.MODEL_NOT_IN_GUIDE, (r.answer as AnswerState.Fallback).reason)
    }

    // ---------------------------------------------------------------- medical refusal

    @Test
    fun medicalQuestionIsRefusedBeforeAnyModelCall() {
        modelReplies(reply("Take 500 mg of paracetamol.", emptyList()))
        for ((q, lang) in listOf(
            "What medicine dose should I take for my chest pain?" to Lang.EN,
            "Hangi ilacı içmeliyim?" to Lang.TR,
        )) {
            val r = ask(q, lang)
            assertTrue("$q -> $r", r is AskResult.Medical)
        }
        coVerify(exactly = 0) { ai.generateOrNull(any(), any(), any(), any()) }
    }

    // ---------------------------------------------------------------- answer guard

    @Test
    fun quotedModelAnswerIsShownWithVerifiedIds() {
        val prompt = slot<String>()
        coEvery { ai.generateOrNull(AiTask.GUIDE_ANSWER, capture(prompt), any(), any()) } returns
            AiResult(reply(carQuote, listOf("en-ready-002", "en-made-up-999")), AiSource.CLOUD)
        val r = ask(carQuestion) as AskResult.Found
        val a = r.answer as AnswerState.Answered
        assertEquals(carQuote, a.text)
        assertEquals(AiSource.CLOUD, a.source)
        assertTrue(a.quotedIds.contains("en-ready-002"))
        assertFalse(a.quotedIds.contains("en-made-up-999"))
        assertTrue(r.hits.any { it.passage.id == "en-ready-002" })
        // Question and passages travel as fenced data.
        assertTrue(prompt.captured.contains("<<<DATA name=question>>>"))
        assertTrue(prompt.captured.contains("<<<DATA name=passages>>>"))
    }

    @Test
    fun answerWithoutPassageQuoteIsReplacedByPassages() {
        modelReplies(reply("Keep driving fast to get home quickly and call your family on the way.", listOf("en-ready-002")))
        val r = ask(carQuestion) as AskResult.Found
        assertEquals(FallbackReason.NOT_QUOTED, (r.answer as AnswerState.Fallback).reason)
        assertEquals(AiSource.ON_DEVICE, r.answer.source)
        assertTrue(r.hits.isNotEmpty())
    }

    @Test
    fun shortQuoteNextToInventedTextIsRefused() {
        val padded = "$carQuote Then keep driving fast to get home quickly, open every window, honk the horn, " +
            "and phone each relative one by one while on the motorway."
        modelReplies(reply(padded, listOf("en-ready-002")))
        val r = ask(carQuestion) as AskResult.Found
        assertEquals(FallbackReason.NOT_QUOTED, (r.answer as AnswerState.Fallback).reason)
    }

    @Test
    fun schemaInvalidReplyFallsBack() {
        modelReplies("""{"answer":"$carQuote","in_guide":"yes"}""")
        val r = ask(carQuestion) as AskResult.Found
        assertEquals(FallbackReason.INVALID_OUTPUT, (r.answer as AnswerState.Fallback).reason)
    }

    @Test
    fun failedAiCallFallsBack() {
        coEvery { ai.generateOrNull(any(), any(), any(), any()) } returns null
        val r = ask(carQuestion) as AskResult.Found
        assertEquals(FallbackReason.AI_FAILED, (r.answer as AnswerState.Fallback).reason)
        assertTrue(r.hits.isNotEmpty())
    }

    // ---------------------------------------------------------------- offline extractive path

    @Test
    fun offlineUsesExtractivePassagesOnly() {
        every { ai.anyAiLikely() } returns false
        modelReplies(reply(carQuote, listOf("en-ready-002")))
        val r = ask(carQuestion) as AskResult.Found
        val f = r.answer as AnswerState.Fallback
        assertEquals(FallbackReason.NO_AI, f.reason)
        assertEquals(null, f.source)
        assertTrue(r.hits.any { it.passage.id == "en-ready-002" })
        coVerify(exactly = 0) { ai.generateOrNull(any(), any(), any(), any()) }
    }

    // ---------------------------------------------------------------- Remote Config thresholds

    @Test
    fun remoteConfigTopKIsRespected() {
        every { ai.anyAiLikely() } returns false
        val def = ask(carQuestion) as AskResult.Found
        assertTrue(def.hits.size in 1..config.value.retrievalTopK)

        config.value = IrisConfig.fromMap(mapOf(IrisConfig.RETRIEVAL_TOP_K to 1L))
        val one = ask(carQuestion) as AskResult.Found
        assertEquals(1, one.hits.size)
        assertEquals(def.hits.first().passage.id, one.hits.first().passage.id)
    }

    @Test
    fun remoteConfigThresholdIsRespected() {
        every { ai.anyAiLikely() } returns false
        assertTrue(ask(carQuestion) is AskResult.Found)
        config.value = IrisConfig.fromMap(mapOf(IrisConfig.RETRIEVAL_THRESHOLD to 1_000.0))
        assertTrue(ask(carQuestion) is AskResult.NotInGuide)
    }

    @Test
    fun remoteConfigMinCoverageIsRespected() {
        every { ai.anyAiLikely() } returns false
        // One guide term among unknown ones: below min_matched_terms, so only retrieval_min_coverage decides.
        val q = "earthquake zorbleflux quantimark plinthogram"
        config.value = IrisConfig.fromMap(
            mapOf(IrisConfig.RETRIEVAL_MIN_MATCHED_TERMS to 2L, IrisConfig.RETRIEVAL_MIN_COVERAGE to 0.2, IrisConfig.RETRIEVAL_THRESHOLD to 0.0),
        )
        assertTrue(ask(q) is AskResult.Found)
        config.value = IrisConfig.fromMap(
            mapOf(IrisConfig.RETRIEVAL_MIN_MATCHED_TERMS to 2L, IrisConfig.RETRIEVAL_MIN_COVERAGE to 0.9, IrisConfig.RETRIEVAL_THRESHOLD to 0.0),
        )
        assertTrue(ask(q) is AskResult.NotInGuide)
    }
}
