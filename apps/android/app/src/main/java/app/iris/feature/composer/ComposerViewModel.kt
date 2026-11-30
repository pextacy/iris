package app.iris.feature.composer

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.iris.firebase.Ai
import app.iris.firebase.AiSource
import app.iris.feature.digest.CloudFailure
import app.iris.feature.digest.CloudOutcome
import app.iris.feature.digest.CloudText
import app.iris.feature.digest.Languages
import app.iris.feature.digest.TargetLanguage
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/**
 * Composer flow: text/voice -> (AI status_extract, PREFER_ON_DEVICE) -> core validator -> review form ->
 * core codec encode -> preview (160 GSM-7 budget) -> the user sends via the system SMS composer, copies or shares.
 */
internal class ComposerViewModel(
    ai: Ai,
    readPrompt: (String) -> String?,
    private val store: LastStatusStore,
    initialLineLang: SmsText.LineLang,
    /** Puts the handed-off code on the family board (and syncs it when a family is joined). */
    private val publishToBoard: suspend (String) -> Unit = {},
    /** Cloud translation of the human line (AiTask.TRANSLATE, PREFER_IN_CLOUD). Null disables the feature. */
    private val cloudText: CloudText? = CloudText(
        generate = { task, prompt, schema, system -> ai.generateOrNull(task, prompt, schema, system) },
        readPrompt = readPrompt,
    ),
) : ViewModel() {

    enum class Phase { INPUT, EXTRACTING, REVIEW }

    data class Preview(
        val code: String,
        val body: String,
        val septets: Int,
        val fits: Boolean,
        val fields: CoreBridge.Validated,
        /** How the optional translated line fitted into [body]. */
        val extraFit: SmsText.ExtraFit = SmsText.ExtraFit.NONE,
    )

    /** A translated copy of the human line, kept only while the line it was made from is unchanged. */
    data class ExtraLine(
        val lang: TargetLanguage,
        /** ASCII-folded translation. */
        val text: String,
        val source: AiSource,
        /** The human line that was translated (never the I1 code). */
        val forLine: String,
    )

    data class UiState(
        val phase: Phase = Phase.INPUT,
        val input: String = "",
        val form: StatusForm = StatusForm(),
        val origin: FormOrigin = FormOrigin.MANUAL,
        /** Why the AI path was not used (null when AI filled the form or the user chose the manual form). */
        val fallback: StatusExtractor.Reason? = null,
        val location: AddedLocation? = null,
        val lineLang: SmsText.LineLang = SmsText.LineLang.TR,
        /** UTC minute written into the code. Fixed while reviewing; refreshed right before handing off. */
        val t: String = IsoTime.nowMinute(),
        val preview: Preview? = null,
        val problems: List<CoreBridge.Problem> = emptyList(),
        /** Set after send/copy/share so the screen can confirm "saved for the family board". */
        val savedAt: Long? = null,
        /** Target language for the optional translated line. */
        val extraLang: TargetLanguage? = null,
        val extraLine: ExtraLine? = null,
        val translatingExtra: Boolean = false,
        val extraFailure: ExtraFailure? = null,
    ) {
        /** Languages offered for the translated line: Latin-script ones that survive ASCII folding, minus the line language. */
        val extraLangOptions: List<TargetLanguage>
            get() = Languages.SMS_TARGETS.filter { it.code != lineLang.tag }

        val aiSource: AiSource?
            get() = when (origin) {
                FormOrigin.ON_DEVICE -> AiSource.ON_DEVICE
                FormOrigin.CLOUD -> AiSource.CLOUD
                FormOrigin.AI_UNKNOWN -> AiSource.UNKNOWN
                FormOrigin.MANUAL -> null
            }
    }

    enum class ExtraFailure { NO_AI, INVALID_OUTPUT, NOT_SMS_SAFE }

    val canTranslate: Boolean get() = cloudText != null

    private val extractor = StatusExtractor(ai, readPrompt)
    private val _state = MutableStateFlow(UiState(lineLang = initialLineLang))
    val state: StateFlow<UiState> = _state.asStateFlow()
    private var extractJob: Job? = null
    private var extraJob: Job? = null

    fun onInputChange(text: String) = _state.update { it.copy(input = text.take(MAX_INPUT)) }

    /** Reads the message with AI. Falls back to the manual form (deterministic) on any failure. */
    fun extract(promptLang: String) {
        val text = _state.value.input.trim()
        if (text.isEmpty()) {
            startManual()
            return
        }
        extractJob?.cancel()
        _state.update { it.copy(phase = Phase.EXTRACTING, fallback = null, savedAt = null) }
        extractJob = viewModelScope.launch {
            when (val r = extractor.extract(text, promptLang)) {
                is StatusExtractor.Result.Extracted -> enterReview(
                    form = r.form,
                    origin = when (r.source) {
                        AiSource.ON_DEVICE -> FormOrigin.ON_DEVICE
                        AiSource.CLOUD -> FormOrigin.CLOUD
                        AiSource.UNKNOWN -> FormOrigin.AI_UNKNOWN
                    },
                    fallback = null,
                )
                is StatusExtractor.Result.Fallback -> enterReview(StatusForm(), FormOrigin.MANUAL, r.reason)
            }
        }
    }

    fun cancelExtract() {
        extractJob?.cancel()
        _state.update { it.copy(phase = Phase.INPUT) }
    }

    /** Manual form path: no AI involved at all. */
    fun startManual() {
        extractJob?.cancel()
        enterReview(StatusForm(), FormOrigin.MANUAL, fallback = null)
    }

    private fun enterReview(form: StatusForm, origin: FormOrigin, fallback: StatusExtractor.Reason?) {
        _state.update {
            it.copy(
                phase = Phase.REVIEW,
                form = form,
                origin = origin,
                fallback = fallback,
                t = IsoTime.nowMinute(),
                savedAt = null,
            )
        }
        rebuild()
    }

    fun backToInput() {
        _state.update { it.copy(phase = Phase.INPUT, preview = null, problems = emptyList()) }
    }

    /** Any user edit of the review form. The values are re-validated and re-encoded at once. */
    fun editForm(change: (StatusForm) -> StatusForm) {
        _state.update { it.copy(form = change(it.form), savedAt = null) }
        rebuild()
    }

    fun setLocation(location: AddedLocation?) {
        _state.update { it.copy(location = location, savedAt = null) }
        rebuild()
    }

    fun setLineLang(lang: SmsText.LineLang) {
        _state.update { it.copy(lineLang = lang, extraLang = it.extraLang?.takeIf { e -> e.code != lang.tag }) }
        rebuild()
    }

    fun setExtraLang(lang: TargetLanguage?) {
        extraJob?.cancel()
        _state.update { it.copy(extraLang = lang, extraLine = null, translatingExtra = false, extraFailure = null) }
        rebuild()
    }

    fun removeExtraLine() = setExtraLang(null)

    /**
     * Translates the human line (only the line; the I1 code is never sent) into [UiState.extraLang], ASCII-folds the
     * result and re-fits the SMS. The user reviews the preview before anything is handed off.
     */
    fun translateExtraLine() {
        val cloud = cloudText ?: return
        val s = _state.value
        val target = s.extraLang ?: return
        val fields = s.preview?.fields ?: return
        val line = SmsText.humanLine(fields, s.lineLang)
        extraJob?.cancel()
        _state.update { it.copy(translatingExtra = true, extraFailure = null, extraLine = null) }
        rebuild()
        extraJob = viewModelScope.launch {
            val sourceLang = Languages.promptName(s.lineLang.tag)
            val r = cloud.translate(line, target, sourceLang)
            _state.update { cur ->
                when {
                    cur.extraLang != target -> cur
                    r is CloudOutcome.Ok -> {
                        val folded = SmsText.foldTranslatedLine(r.value.text, line)
                        if (folded == null) {
                            cur.copy(translatingExtra = false, extraFailure = ExtraFailure.NOT_SMS_SAFE)
                        } else {
                            cur.copy(translatingExtra = false, extraLine = ExtraLine(target, folded, r.source, line))
                        }
                    }
                    r is CloudOutcome.Failed -> cur.copy(
                        translatingExtra = false,
                        extraFailure = if (r.reason == CloudFailure.INVALID_OUTPUT) ExtraFailure.INVALID_OUTPUT else ExtraFailure.NO_AI,
                    )
                    else -> cur
                }
            }
            rebuild()
        }
    }

    fun refreshTime() {
        _state.update { it.copy(t = IsoTime.nowMinute()) }
        rebuild()
    }

    /**
     * Called right before the SMS composer / copy / share. Refreshes the time, re-encodes, saves the status for
     * the family board and returns the final body (null if the form is invalid).
     */
    fun prepareHandOff(source: String = currentSourceWire()): String? {
        refreshTime()
        val s = _state.value
        val p = s.preview ?: return null
        val f = p.fields
        store.save(
            LastStatus(
                code = p.code,
                smsBody = p.body,
                state = f.state.letter,
                people = f.people,
                injured = f.injured,
                building = f.building,
                needs = NeedLetter.entries.filter { it in f.needs }.joinToString("") { it.letter },
                geohash = f.geohash,
                t = f.t,
                name = f.name,
                source = source,
                savedAt = System.currentTimeMillis(),
            ),
        )
        _state.update { it.copy(savedAt = System.currentTimeMillis()) }
        val code = p.code
        viewModelScope.launch { runCatching { publishToBoard(code) } }
        return p.body
    }

    /** Starts again with an empty message (keeps the chosen line language). */
    fun reset() {
        extractJob?.cancel()
        extraJob?.cancel()
        _state.update { UiState(lineLang = it.lineLang) }
    }

    private fun currentSourceWire(): String = _state.value.aiSource?.wire ?: "manual"

    private fun rebuild() {
        val s = _state.value
        if (s.phase != Phase.REVIEW) return
        val outcome = CoreBridge.validateAndEncode(CoreBridge.formJson(s.form), s.t, s.location?.geohash)
        _state.update {
            when (outcome) {
                is CoreBridge.Outcome.Ok -> {
                    val line = SmsText.humanLine(outcome.fields, it.lineLang)
                    // A translation of an older line (or into the line language itself) is stale: drop it.
                    val extra = it.extraLine?.takeIf { e -> e.forLine == line && e.lang.code != it.lineLang.tag }
                    val fitted = SmsText.bodyWithExtra(outcome.code, line, extra?.text)
                    val body = fitted.body
                    val septets = SmsText.septets(body)
                    it.copy(
                        extraLine = extra,
                        preview = Preview(
                            code = outcome.code,
                            body = body,
                            septets = septets,
                            fits = septets <= SmsText.BUDGET && SmsText.isAscii(body),
                            fields = outcome.fields,
                            extraFit = fitted.extra,
                        ),
                        problems = emptyList(),
                    )
                }
                is CoreBridge.Outcome.Invalid -> it.copy(preview = null, problems = outcome.problems)
            }
        }
    }

    private companion object {
        const val MAX_INPUT = 1_000
    }
}
