package app.iris.feature.guide

import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.iris.AppContainer
import app.iris.core.guard.AnswerGuard
import app.iris.core.guard.MedicalQuestion
import app.iris.core.retrieval.Bm25
import app.iris.core.retrieval.Bm25Index
import app.iris.core.retrieval.GuidePack
import app.iris.core.retrieval.GuideSource
import app.iris.core.retrieval.Lang
import app.iris.core.retrieval.Passage
import app.iris.core.retrieval.RetrievalHit
import app.iris.firebase.AiSource
import app.iris.firebase.AiTask
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/** A loaded guide pack with its BM25 index and sections in pack order. */
internal class LoadedGuide(val pack: GuidePack, val lang: Lang, val index: Bm25Index) {
    val sections: List<GuideSection> = pack.passages
        .groupBy { it.section.ifBlank { "-" } }
        .map { (name, passages) -> GuideSection(name, passages) }

    fun sourceOf(p: Passage): GuideSource? = index.sourcesById[p.sourceId]
}

internal data class GuideSection(val name: String, val passages: List<Passage>)

/** Process-wide cache so packs are parsed and indexed once, not on every tab switch. */
internal object GuideStore {
    private val mutex = Mutex()
    private val cache = HashMap<Lang, LoadedGuide>()

    suspend fun load(container: AppContainer, lang: Lang): LoadedGuide? = mutex.withLock {
        cache[lang] ?: withContext(Dispatchers.Default) {
            val pack = GuidePack.parseOrNull(container.readGuidePack(lang.code)) ?: return@withContext null
            LoadedGuide(pack, lang, Bm25.buildIndex(pack, lang))
        }?.also { cache[lang] = it }
    }
}

internal enum class GuideMode { ASK, BROWSE }

internal sealed interface PackState {
    data object Loading : PackState
    data class Ready(val guide: LoadedGuide) : PackState
    /** pack.json missing or invalid in this build. */
    data object Missing : PackState
}

/** Why passages are shown instead of a model answer. */
internal enum class FallbackReason {
    /** No AI in this build, or no on-device model and no network. */
    NO_AI,
    /** The AI call failed or timed out. */
    AI_FAILED,
    /** The reply did not match the output schema. */
    INVALID_OUTPUT,
    /** The reply did not quote a passage word for word. */
    NOT_QUOTED,
    /** The model said the passages do not answer the question. */
    MODEL_NOT_IN_GUIDE,
}

internal sealed interface AnswerState {
    data object Generating : AnswerState
    data class Answered(val text: String, val source: AiSource, val quotedIds: Set<String>) : AnswerState
    data class Fallback(val reason: FallbackReason, val source: AiSource?) : AnswerState
}

/** Online "longer explanation" (guide_explain, cloud) for an answered question. */
internal sealed interface ExplainState {
    data object Idle : ExplainState
    data object Generating : ExplainState
    data class Answered(val text: String, val source: AiSource, val quotedIds: Set<String>) : ExplainState
    /** The long reply was refused (or could not be made): the passages are shown instead. */
    data class Fallback(val reason: FallbackReason, val source: AiSource?) : ExplainState
}

/**
 * True when the "Longer explanation" action may be offered: passages were found for a non-medical question,
 * the short answer is done and was not "not in the guide", and a connection plus Firebase are available.
 */
internal fun canExplain(result: AskResult?, online: Boolean, firebase: Boolean): Boolean {
    if (!online || !firebase) return false
    val found = result as? AskResult.Found ?: return false
    if (found.hits.isEmpty()) return false
    if (MedicalQuestion.isMedicalDiagnosisQuestion(found.question)) return false
    val a = found.answer
    if (a is AnswerState.Generating) return false
    if (a is AnswerState.Fallback && a.reason == FallbackReason.MODEL_NOT_IN_GUIDE) return false
    return found.explain is ExplainState.Idle || found.explain is ExplainState.Fallback
}

internal sealed interface AskResult {
    val question: String
    val lang: Lang

    /**
     * The question asks for a medical diagnosis, medicine or dose (MedicalQuestion): show the "call 112"
     * message; the model is never asked. [hits] are the guide's own passages, offered for reading only.
     */
    data class Medical(
        override val question: String,
        override val lang: Lang,
        val hits: List<RetrievalHit>,
    ) : AskResult

    /** No passage above the threshold: show NOT_IN_GUIDE and the 112 button. */
    data class NotInGuide(override val question: String, override val lang: Lang) : AskResult

    /**
     * Passages found (always shown); [answer] is the optional guarded model answer; [explain] is the optional
     * online "longer explanation" from the same passages.
     */
    data class Found(
        override val question: String,
        override val lang: Lang,
        val hits: List<RetrievalHit>,
        val answer: AnswerState,
        val explain: ExplainState = ExplainState.Idle,
    ) : AskResult
}

internal data class GuideUiState(
    val lang: Lang,
    val mode: GuideMode = GuideMode.ASK,
    val pack: PackState = PackState.Loading,
    val question: String = "",
    val result: AskResult? = null,
    val expandedSection: String? = null,
)

/**
 * Guide Q&A: medical-diagnosis check (-> call 112, no model) -> BM25 top-k over the stored pack (threshold and k from Remote Config) -> guide_answer with
 * PREFER_ON_DEVICE -> schema check -> answer guard. Passages are always shown, so the screen is useful with no
 * AI at all; the model never answers from its own knowledge.
 */
internal class GuideViewModel(private val container: AppContainer, initialLang: Lang) : ViewModel() {

    private val _state = MutableStateFlow(GuideUiState(lang = initialLang))
    val state: StateFlow<GuideUiState> = _state.asStateFlow()

    private var loadJob: Job? = null
    private var askJob: Job? = null
    private var explainJob: Job? = null

    init {
        load(initialLang)
    }

    fun setLang(lang: Lang) {
        if (lang == _state.value.lang && _state.value.pack !is PackState.Missing) return
        askJob?.cancel()
        explainJob?.cancel()
        _state.update { it.copy(lang = lang, pack = PackState.Loading, result = null, expandedSection = null) }
        load(lang)
    }

    fun setMode(mode: GuideMode) = _state.update { it.copy(mode = mode) }

    fun setQuestion(q: String) = _state.update { it.copy(question = q.take(MAX_QUESTION)) }

    fun toggleSection(name: String) = _state.update {
        it.copy(expandedSection = if (it.expandedSection == name) null else name)
    }

    fun clear() {
        askJob?.cancel()
        explainJob?.cancel()
        _state.update { it.copy(question = "", result = null) }
    }

    private fun load(lang: Lang) {
        loadJob?.cancel()
        loadJob = viewModelScope.launch {
            val guide = GuideStore.load(container, lang)
            _state.update {
                if (it.lang != lang) it
                else it.copy(pack = if (guide != null) PackState.Ready(guide) else PackState.Missing)
            }
        }
    }

    fun ask() {
        val s = _state.value
        val question = s.question.trim()
        val guide = (s.pack as? PackState.Ready)?.guide ?: return
        if (question.isEmpty()) return
        askJob?.cancel()
        explainJob?.cancel()
        askJob = viewModelScope.launch {
            val config = container.remoteConfig.config.value
            val hits = withContext(Dispatchers.Default) {
                Bm25.search(
                    guide.index,
                    question,
                    topK = config.retrievalTopK,
                    threshold = config.retrievalThreshold,
                    minMatchedTerms = config.retrievalMinMatchedTerms,
                    minCoverage = config.retrievalMinCoverage,
                )
            }
            // Medical-diagnosis questions go to 112 before any model call (same order as the web desk).
            if (MedicalQuestion.isMedicalDiagnosisQuestion(question)) {
                publish(AskResult.Medical(question, guide.lang, hits))
                return@launch
            }
            if (hits.isEmpty()) {
                _state.update { it.copy(result = AskResult.NotInGuide(question, guide.lang)) }
                return@launch
            }
            val ai = container.ai
            if (!ai.anyAiLikely()) {
                publish(AskResult.Found(question, guide.lang, hits, AnswerState.Fallback(FallbackReason.NO_AI, null)))
                return@launch
            }
            publish(AskResult.Found(question, guide.lang, hits, AnswerState.Generating))
            val answer = generateAnswer(question, guide.lang, hits)
            publish(AskResult.Found(question, guide.lang, hits, answer))
        }
    }

    private fun publish(result: AskResult) = _state.update { it.copy(result = result) }

    /**
     * Online only: asks the cloud model (guide_explain) for up to 8 sentences copied from the SAME top passages,
     * fenced as DATA. The reply goes through [ExplainGuard]; if it fails, the passages are shown instead.
     * Never runs for medical or out-of-guide questions.
     */
    fun explain() {
        val found = _state.value.result as? AskResult.Found ?: return
        if (!canExplain(found, container.connectivity.online.value, container.firebaseAvailable)) return
        explainJob?.cancel()
        explainJob = viewModelScope.launch {
            updateExplain(found, ExplainState.Generating)
            updateExplain(found, generateExplanation(found))
        }
    }

    /** Sets [explain] only if the same question is still on screen. */
    private fun updateExplain(found: AskResult.Found, explain: ExplainState) = _state.update { s ->
        val cur = s.result as? AskResult.Found
        if (cur == null || cur.question != found.question || cur.hits != found.hits) s
        else s.copy(result = cur.copy(explain = explain))
    }

    private suspend fun generateExplanation(found: AskResult.Found): ExplainState {
        val template = GuidePromptTemplate.parseOrNull(container.readPrompt(AiTask.GUIDE_EXPLAIN.promptId))
            ?: return ExplainState.Fallback(FallbackReason.NO_AI, null)
        val passages = found.hits.map { it.passage }
        val (system, user) = try {
            PromptRender.render(template, PromptRender.guideAnswerVars(found.question, passages, found.lang))
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "guide_explain prompt render failed", e)
            return ExplainState.Fallback(FallbackReason.NO_AI, null)
        }
        val result = try {
            container.ai.generateOrNull(AiTask.GUIDE_EXPLAIN, user, template.outputSchema, system)
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.w(TAG, "guide_explain failed", t)
            null
        } ?: return ExplainState.Fallback(FallbackReason.AI_FAILED, null)

        return when (val c = ExplainGuard.check(result.text, found.hits)) {
            is ExplainCheck.Accepted -> ExplainState.Answered(c.text, result.source, c.quotedIds)
            is ExplainCheck.Rejected -> ExplainState.Fallback(c.reason, result.source)
        }
    }

    private suspend fun generateAnswer(question: String, lang: Lang, hits: List<RetrievalHit>): AnswerState {
        val template = GuidePromptTemplate.parseOrNull(container.readPrompt(AiTask.GUIDE_ANSWER.promptId))
            ?: return AnswerState.Fallback(FallbackReason.NO_AI, null)
        val passages = hits.map { it.passage }
        val (system, user) = try {
            PromptRender.render(template, PromptRender.guideAnswerVars(question, passages, lang))
        } catch (e: IllegalArgumentException) {
            Log.w(TAG, "guide_answer prompt render failed", e)
            return AnswerState.Fallback(FallbackReason.NO_AI, null)
        }

        val result = try {
            container.ai.generateOrNull(AiTask.GUIDE_ANSWER, user, template.outputSchema, system)
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.w(TAG, "guide_answer failed", t)
            null
        } ?: return AnswerState.Fallback(FallbackReason.AI_FAILED, null)

        val parsed = GuideAnswerParser.parse(result.text)
            ?: return AnswerState.Fallback(FallbackReason.INVALID_OUTPUT, result.source)

        if (!parsed.inGuide || AnswerGuard.isNotInGuide(parsed.answer)) {
            return AnswerState.Fallback(FallbackReason.MODEL_NOT_IN_GUIDE, result.source)
        }

        val guard = AnswerGuard.guardAnswer(parsed.answer, hits)
        val text = guard.answer
        if (!guard.quoted || text == null) return AnswerState.Fallback(FallbackReason.NOT_QUOTED, result.source)
        // Same rule as the web desk: most of the answer must be verbatim guide text, so one short real quote
        // next to invented sentences is refused and the passages are shown instead.
        if (QuoteCoverage.coverage(text, hits.map { it.passage.text }) < QuoteCoverage.MIN_COVERAGE) {
            return AnswerState.Fallback(FallbackReason.NOT_QUOTED, result.source)
        }

        // Mark as "quoted" only the passages the guard verified word for word (not the model's own list).
        return AnswerState.Answered(text, result.source, guard.quotedPassageIds.toSet())
    }

    private companion object {
        const val TAG = "IrisGuide"
        const val MAX_QUESTION = 500
    }
}
