package app.iris.feature.digest

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.iris.firebase.AiSource
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Announcement digest (PRD 2) and translation. Both are cloud-preferred and only offered online; offline the
 * screen keeps the pasted original text and the links found in it (deterministic, no AI).
 */
internal class DigestViewModel(
    private val cloud: CloudText,
    initialUiLang: String,
) : ViewModel() {

    data class Digest(val parsed: DigestParsed, val source: AiSource, val links: List<ExtractedLink>)
    data class Translation(val parsed: TranslationParsed, val source: AiSource, val target: TargetLanguage)

    data class UiState(
        val input: String = "",
        val sourceName: String = "",
        /** Digest output language: "tr" or "en". */
        val outLang: String = "en",
        val running: Boolean = false,
        val digest: Digest? = null,
        val digestFailure: CloudFailure? = null,
        val target: TargetLanguage = Languages.find("tr"),
        val translating: Boolean = false,
        val translation: Translation? = null,
        val translateFailure: CloudFailure? = null,
    ) {
        /** Links found in the pasted text without AI. */
        val localLinks: List<ExtractedLink> get() = Links.extract(input)
        /** What Translate works on: the digest lines when there is a digest, else the pasted text. */
        val translateInput: String
            get() = digest?.parsed?.lines?.joinToString("\n") { it.text } ?: input.trim()
    }

    private val _state = MutableStateFlow(
        UiState(
            outLang = if (initialUiLang == "tr") "tr" else "en",
            target = Languages.find(if (initialUiLang == "tr") "en" else "tr"),
        ),
    )
    val state: StateFlow<UiState> = _state.asStateFlow()

    private var digestJob: Job? = null
    private var translateJob: Job? = null

    fun onInput(text: String) = _state.update {
        it.copy(input = text.take(DigestLimits.MAX_ANNOUNCEMENT_CHARS), digest = null, digestFailure = null, translation = null, translateFailure = null)
    }

    fun onSourceName(text: String) = _state.update { it.copy(sourceName = text.take(DigestLimits.MAX_SOURCE_CHARS)) }

    fun setOutLang(lang: String) = _state.update { it.copy(outLang = if (lang == "tr") "tr" else "en") }

    fun setTarget(t: TargetLanguage) = _state.update { it.copy(target = t, translation = null, translateFailure = null) }

    fun summarise() {
        val s = _state.value
        val text = s.input.trim()
        if (text.isEmpty() || s.running) return
        digestJob?.cancel()
        _state.update { it.copy(running = true, digest = null, digestFailure = null, translation = null, translateFailure = null) }
        digestJob = viewModelScope.launch {
            when (val r = cloud.digest(text, s.outLang, s.sourceName)) {
                is CloudOutcome.Ok -> _state.update {
                    it.copy(
                        running = false,
                        digest = Digest(r.value, r.source, Links.merge(r.value.links, Links.extract(text))),
                    )
                }
                is CloudOutcome.Failed -> _state.update { it.copy(running = false, digestFailure = r.reason) }
            }
        }
    }

    fun cancel() {
        digestJob?.cancel()
        translateJob?.cancel()
        _state.update { it.copy(running = false, translating = false) }
    }

    fun translate() {
        val s = _state.value
        val text = s.translateInput
        if (text.isEmpty() || s.translating) return
        translateJob?.cancel()
        val target = s.target
        _state.update { it.copy(translating = true, translation = null, translateFailure = null) }
        translateJob = viewModelScope.launch {
            when (val r = cloud.translate(text, target)) {
                is CloudOutcome.Ok -> _state.update { it.copy(translating = false, translation = Translation(r.value, r.source, target)) }
                is CloudOutcome.Failed -> _state.update { it.copy(translating = false, translateFailure = r.reason) }
            }
        }
    }

    fun clear() {
        cancel()
        _state.update { UiState(outLang = it.outLang, target = it.target) }
    }
}
