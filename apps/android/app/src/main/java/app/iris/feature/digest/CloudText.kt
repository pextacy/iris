package app.iris.feature.digest

import app.iris.firebase.AiResult
import app.iris.firebase.AiSource
import app.iris.firebase.AiTask
import kotlinx.coroutines.CancellationException

/** One AI call: (task, user prompt, schema, system) -> result, or null when no AI source answered. */
internal typealias Generate = suspend (task: AiTask, prompt: String, schema: String?, system: String?) -> AiResult?

/** Why a cloud text task produced nothing usable. */
internal enum class CloudFailure { NO_PROMPT, NO_AI, INVALID_OUTPUT }

internal sealed interface CloudOutcome<out T> {
    data class Ok<T>(val value: T, val source: AiSource) : CloudOutcome<T>
    data class Failed(val reason: CloudFailure, val source: AiSource? = null) : CloudOutcome<Nothing>
}

/**
 * Digest and translate calls (AiTask.DIGEST and AiTask.TRANSLATE, both PREFER_IN_CLOUD). Untrusted text only
 * enters the prompt as fenced DATA ([CloudPrompts]); output is validated by [DigestParser] / [TranslateParser].
 * Shared by the digest screen and the composer's translated line.
 */
internal class CloudText(
    private val generate: Generate,
    private val readPrompt: (String) -> String?,
) {
    suspend fun digest(announcement: String, outLang: String, source: String): CloudOutcome<DigestParsed> {
        val t = PromptTemplate.parseOrNull(readPrompt("digest")) ?: return CloudOutcome.Failed(CloudFailure.NO_PROMPT)
        val text = announcement.take(DigestLimits.MAX_ANNOUNCEMENT_CHARS)
        val p = runCatching { CloudPrompts.digest(t, text, outLang, source) }.getOrNull()
            ?: return CloudOutcome.Failed(CloudFailure.NO_PROMPT)
        val r = call(AiTask.DIGEST, p, t.outputSchema) ?: return CloudOutcome.Failed(CloudFailure.NO_AI)
        val parsed = DigestParser.parse(r.text, text) ?: return CloudOutcome.Failed(CloudFailure.INVALID_OUTPUT, r.source)
        return CloudOutcome.Ok(parsed, r.source)
    }

    suspend fun translate(text: String, target: TargetLanguage, sourceLang: String = "auto-detect"): CloudOutcome<TranslationParsed> {
        val t = PromptTemplate.parseOrNull(readPrompt("translate")) ?: return CloudOutcome.Failed(CloudFailure.NO_PROMPT)
        val input = text.take(DigestLimits.MAX_TRANSLATE_CHARS)
        val p = runCatching { CloudPrompts.translate(t, input, target, sourceLang) }.getOrNull()
            ?: return CloudOutcome.Failed(CloudFailure.NO_PROMPT)
        val r = call(AiTask.TRANSLATE, p, t.outputSchema) ?: return CloudOutcome.Failed(CloudFailure.NO_AI)
        val parsed = TranslateParser.parse(r.text, input) ?: return CloudOutcome.Failed(CloudFailure.INVALID_OUTPUT, r.source)
        return CloudOutcome.Ok(parsed, r.source)
    }

    private suspend fun call(task: AiTask, p: RenderedPrompt, schema: String?): AiResult? = try {
        generate(task, p.user, schema, p.system)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }
}
