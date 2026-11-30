package app.iris.feature.composer

import android.util.Log
import app.iris.firebase.Ai
import app.iris.firebase.AiSource
import app.iris.firebase.AiTask
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Free text / voice transcript -> status fields, via spec/prompts/status_extract.json.
 *
 * Firebase AI Logic hybrid, PREFER_ON_DEVICE (AiTask.STATUS_EXTRACT). The user's text is untrusted DATA and is
 * placed inside a `<<<DATA name=message>>>` fence. Model output is parsed as JSON and validated by the core
 * validator; it is never trusted or executed. Any failure returns a [Result.Fallback] so the screen opens the
 * manual form (deterministic path).
 */
internal class StatusExtractor(
    private val ai: Ai,
    private val readPrompt: (String) -> String?,
) {
    sealed interface Result {
        data class Extracted(val form: StatusForm, val source: AiSource) : Result
        data class Fallback(val reason: Reason) : Result
    }

    enum class Reason { NO_AI, NO_PROMPT, INVALID_OUTPUT }

    private val json = Json { ignoreUnknownKeys = true; isLenient = false }

    suspend fun extract(message: String, lang: String): Result {
        val template = loadTemplate() ?: return Result.Fallback(Reason.NO_PROMPT)
        val (system, user) = try {
            PromptText.renderPair(
                template.system,
                template.userTemplate,
                plain = mapOf("lang" to lang),
                data = mapOf("message" to message),
            )
        } catch (t: Throwable) {
            Log.w(TAG, "status_extract render failed", t)
            return Result.Fallback(Reason.NO_PROMPT)
        }

        val result = try {
            ai.generateOrNull(AiTask.STATUS_EXTRACT, prompt = user, schema = template.schema, system = system)
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.w(TAG, "status_extract failed", t)
            null
        } ?: return Result.Fallback(Reason.NO_AI)

        val parsed = CoreBridge.parseModelOutput(result.text) ?: return Result.Fallback(Reason.INVALID_OUTPUT)
        return when (val outcome = CoreBridge.validateOnly(parsed, IsoTime.nowMinute())) {
            is CoreBridge.Outcome.Ok -> {
                val f = outcome.fields
                Result.Extracted(
                    StatusForm(
                        state = f.state,
                        people = f.people,
                        injured = f.injured,
                        building = f.building,
                        needs = f.needs,
                        name = f.name.orEmpty(),
                    ),
                    result.source,
                )
            }
            is CoreBridge.Outcome.Invalid -> {
                Log.i(TAG, "status_extract output rejected: ${outcome.problems.joinToString { it.field + ":" + it.code }}")
                Result.Fallback(Reason.INVALID_OUTPUT)
            }
        }
    }

    private data class Template(val system: String, val userTemplate: String, val schema: String?)

    private fun loadTemplate(): Template? = try {
        readPrompt("status_extract")?.let { text ->
            val obj = json.parseToJsonElement(text) as JsonObject
            Template(
                system = obj.getValue("system").jsonPrimitive.content,
                userTemplate = obj.getValue("user_template").jsonPrimitive.content,
                schema = obj["output_schema"]?.toString(),
            )
        }
    } catch (t: Throwable) {
        Log.w(TAG, "status_extract prompt unreadable", t)
        null
    }

    private companion object {
        const val TAG = "IrisComposer"
    }
}

/**
 * Prompt rendering compatible with packages/core/src/prompts.ts:
 * `{{name}}` -> trusted plain value (one line); `{{data:name}}` -> fenced untrusted data block
 * `<<<DATA name=<name>>>>\n<value>\n<<<END DATA>>>` with every `<<<` in the value broken up.
 */
internal object PromptText {
    private const val FENCE_OPEN = "<<<DATA name="
    private const val FENCE_CLOSE = "<<<END DATA>>>"
    private val PLACEHOLDER = Regex("""\{\{\s*(data:)?\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}""")
    private val LT_LOOKALIKES = Regex("[\uFF1C\uFE64\u2039\u3008\u27E8\u2329\u276E\u02C2]")
    private val CONTROL = Regex("[\u0000-\u0008\u000B-\u001F\u007F\u202A-\u202E\u2066-\u2069]")
    private val ZW_BETWEEN_LT = Regex("<[\u200B-\u200D\u2060\uFEFF]+(?=<)")

    fun neutralise(value: String): String {
        var s = value.replace(Regex("\r\n?"), "\n").replace(CONTROL, "").replace(LT_LOOKALIKES, "<")
        s = s.replace(ZW_BETWEEN_LT, "<")
        while (s.contains("<<<")) s = s.replace("<<<", "< < <")
        return s
    }

    fun fenceData(name: String, value: String): String {
        val safe = name.replace(Regex("[^A-Za-z0-9_-]"), "_").take(40).ifEmpty { "data" }
        return "$FENCE_OPEN$safe>>>\n${neutralise(value)}\n$FENCE_CLOSE"
    }

    /** Renders system and user text in one pass each. Data placeholders are refused in [system]. */
    fun renderPair(
        system: String,
        userTemplate: String,
        plain: Map<String, String>,
        data: Map<String, String>,
    ): Pair<String, String> {
        fun render(text: String, allowData: Boolean): String = PLACEHOLDER.replace(text) { m ->
            val isData = m.groupValues[1].isNotEmpty()
            val key = m.groupValues[2]
            if (isData) {
                require(allowData) { "data placeholder in system prompt" }
                fenceData(key, data[key] ?: error("missing data var $key"))
            } else {
                neutralise(plain[key] ?: error("missing var $key")).replace(Regex("\n+"), " ")
            }
        }
        return render(system, allowData = false) to render(userTemplate, allowData = true)
    }
}
