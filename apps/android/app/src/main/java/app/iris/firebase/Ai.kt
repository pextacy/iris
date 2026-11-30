package app.iris.firebase

import android.util.Log
import app.iris.Connectivity
import com.google.firebase.Firebase
import com.google.firebase.ai.DownloadStatus
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.OnDeviceModelStatus
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.GenerativeBackend
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeout

/** Where an AI answer was produced. Shown as a badge next to every AI result. */
enum class AiSource(val wire: String) {
    ON_DEVICE("on-device"),
    CLOUD("cloud"),
    /** The SDK did not report a source. */
    UNKNOWN("unknown"),
}

data class AiResult(val text: String, val source: AiSource)

/**
 * Inference routing (PLAN.md section 2). [promptId] matches spec/prompts/<id>.json.
 * [maxOutputTokens] stays at or below 256 for on-device-first tasks (AICore guidance).
 */
enum class AiTask(val promptId: String, val preferOnDevice: Boolean, val maxOutputTokens: Int) {
    STATUS_EXTRACT("status_extract", preferOnDevice = true, maxOutputTokens = 200),
    GUIDE_ANSWER("guide_answer", preferOnDevice = true, maxOutputTokens = 256),
    /** Online-only "longer explanation" from the same guide passages (up to 8 quoted sentences). */
    GUIDE_EXPLAIN("guide_explain", preferOnDevice = false, maxOutputTokens = 768),
    TRIAGE("triage", preferOnDevice = true, maxOutputTokens = 256),
    DIGEST("digest", preferOnDevice = false, maxOutputTokens = 512),
    TRANSLATE("translate", preferOnDevice = false, maxOutputTokens = 1024),
}

/** No AI is reachable (no Firebase config, no on-device model and no cloud). Callers fall back to deterministic behaviour. */
class AiUnavailableException(message: String, cause: Throwable? = null) : Exception(message, cause)

/** On-device model state as reported by `GenerativeModel.onDeviceExtension`. */
sealed interface OnDeviceState {
    data object Unknown : OnDeviceState
    data object Checking : OnDeviceState
    data object Available : OnDeviceState
    /** Supported device; the model can be downloaded from Settings (the SDK never downloads on demand). */
    data object Downloadable : OnDeviceState
    data class Downloading(val bytesDownloaded: Long?, val bytesTotal: Long?) : OnDeviceState {
        val fraction: Float?
            get() = if (bytesDownloaded != null && bytesTotal != null && bytesTotal > 0)
                (bytesDownloaded.toFloat() / bytesTotal).coerceIn(0f, 1f) else null
    }
    /** Device not eligible for Gemini Nano / AICore. Cloud fallback only. */
    data object Unavailable : OnDeviceState
    /** Firebase not configured in this build, so AI Logic (and its on-device path) cannot start. */
    data object NotConfigured : OnDeviceState
    data class Failed(val message: String) : OnDeviceState
}

enum class CloudState { NOT_CONFIGURED, OFFLINE, READY, FAILED }

/** Why the last cloud call failed (shown in Settings). */
enum class CloudFailure {
    /** Firebase rejected the App Check token (AI Logic enforces App Check). */
    APP_CHECK,
    OTHER,
}

/**
 * Recognises App Check rejections from Firebase AI Logic. The backend answers 401/403 with a message naming
 * App Check (for example "Firebase App Check token is invalid"); the SDK surfaces it in the exception text or
 * its cause chain.
 */
object AppCheckErrors {
    private val APP_CHECK = Regex("app[\\s_-]?check", RegexOption.IGNORE_CASE)

    fun isRejectionText(text: String?): Boolean = text != null && APP_CHECK.containsMatchIn(text)

    fun isRejection(t: Throwable?): Boolean {
        var cur = t
        var depth = 0
        while (cur != null && depth < 8) {
            if (isRejectionText(cur.message) || isRejectionText(cur.javaClass.simpleName)) return true
            cur = cur.cause
            depth++
        }
        return false
    }
}

/**
 * Firebase AI Logic hybrid inference.
 *
 * - PREFER_ON_DEVICE for status_extract, guide_answer, triage; PREFER_IN_CLOUD for digest and translate.
 * - Android has no default cloud model, so the model name always comes from Remote Config `cloud_model`.
 * - Manual response schemas only work with ONLY_IN_CLOUD, so a [schema] is appended to the prompt as a strict
 *   JSON instruction. Callers MUST validate the returned text against the schema before using it.
 * - Incoming messages must already be inside fenced DATA blocks in [prompt] (see spec/prompts).
 */
class Ai(
    private val remoteConfig: RemoteConfigRepo,
    private val connectivity: Connectivity,
) {
    private val _onDevice = MutableStateFlow<OnDeviceState>(
        if (FirebaseInit.isAvailable) OnDeviceState.Unknown else OnDeviceState.NotConfigured
    )
    val onDevice: StateFlow<OnDeviceState> = _onDevice.asStateFlow()

    private val _lastCloudError = MutableStateFlow<String?>(null)
    val lastCloudError: StateFlow<String?> = _lastCloudError.asStateFlow()

    private val _lastCloudFailure = MutableStateFlow<CloudFailure?>(null)
    /** Kind of the last cloud failure; null after a successful cloud answer. */
    val lastCloudFailure: StateFlow<CloudFailure?> = _lastCloudFailure.asStateFlow()

    private val models = HashMap<String, GenerativeModel>()
    private val modelLock = Mutex()
    private val downloadLock = Mutex()

    val isConfigured: Boolean get() = FirebaseInit.isAvailable

    fun cloudState(): CloudState = when {
        !FirebaseInit.isAvailable -> CloudState.NOT_CONFIGURED
        !connectivity.online.value -> CloudState.OFFLINE
        _lastCloudError.value != null -> CloudState.FAILED
        else -> CloudState.READY
    }

    /** True when some AI path may work right now (on-device ready, or cloud reachable). */
    fun anyAiLikely(): Boolean =
        FirebaseInit.isAvailable && (_onDevice.value == OnDeviceState.Available || connectivity.online.value)

    /**
     * Runs one single-turn generation.
     * @param system optional system text (merged into the prompt: on-device is single-turn).
     * @param schema optional JSON schema text (e.g. a spec/prompts output_schema) the reply must match.
     * @throws AiUnavailableException when no AI source can answer.
     */
    suspend fun generate(task: AiTask, prompt: String, schema: String? = null, system: String? = null): AiResult {
        if (!FirebaseInit.isAvailable) throw AiUnavailableException("Firebase is not configured in this build")
        val fullPrompt = buildString {
            if (!system.isNullOrBlank()) append(system.trim()).append("\n\n")
            append(prompt.trim())
            if (!schema.isNullOrBlank()) {
                append("\n\nReturn ONLY one JSON value that matches this JSON schema. ")
                append("No prose, no markdown, no code fences.\nSCHEMA:\n")
                append(schema.trim())
            }
        }
        val model = try {
            modelFor(task)
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            throw AiUnavailableException("Could not create the model", t)
        }

        var attempt = 0
        while (true) {
            try {
                val response = withTimeout(TIMEOUT_MS) { model.generateContent(fullPrompt) }
                val text = response.text?.let(::stripFences)
                    ?: throw AiUnavailableException("Empty response")
                val source = when (response.inferenceSource) {
                    InferenceSource.ON_DEVICE -> AiSource.ON_DEVICE
                    InferenceSource.IN_CLOUD -> AiSource.CLOUD
                    else -> AiSource.UNKNOWN
                }
                if (source != AiSource.ON_DEVICE) {
                    _lastCloudError.value = null
                    _lastCloudFailure.value = null
                    // AI Logic enforces App Check, so a cloud answer means the token was accepted.
                    if (source == AiSource.CLOUD) AppCheck.markAccepted()
                }
                return AiResult(text, source)
            } catch (e: CancellationException) {
                throw e
            } catch (e: AiUnavailableException) {
                throw e
            } catch (t: Throwable) {
                if (isTransient(t) && attempt < RETRY_DELAYS_MS.size) {
                    delay(RETRY_DELAYS_MS[attempt++])
                    continue
                }
                Log.w(TAG, "generate(${task.promptId}) failed", t)
                _lastCloudError.value = t.message ?: t.javaClass.simpleName
                if (AppCheckErrors.isRejection(t)) {
                    _lastCloudFailure.value = CloudFailure.APP_CHECK
                    AppCheck.markRejected()
                } else {
                    _lastCloudFailure.value = CloudFailure.OTHER
                }
                throw AiUnavailableException(t.message ?: "AI request failed", t)
            }
        }
    }

    /** Like [generate] but returns null instead of throwing, for deterministic fallbacks. */
    suspend fun generateOrNull(task: AiTask, prompt: String, schema: String? = null, system: String? = null): AiResult? =
        try {
            generate(task, prompt, schema, system)
        } catch (e: CancellationException) {
            throw e
        } catch (_: AiUnavailableException) {
            null
        }

    /** Checks the on-device model status; warms it up when available. Never throws. */
    suspend fun refreshOnDeviceStatus() {
        if (!FirebaseInit.isAvailable) {
            _onDevice.value = OnDeviceState.NotConfigured
            return
        }
        if (_onDevice.value is OnDeviceState.Downloading) return
        _onDevice.value = OnDeviceState.Checking
        _onDevice.value = try {
            val ext = modelFor(AiTask.STATUS_EXTRACT).onDeviceExtension
            if (ext == null) {
                OnDeviceState.Unavailable
            } else {
                val status = ext.checkStatus()
                when (status) {
                    OnDeviceModelStatus.AVAILABLE -> {
                        runCatching { ext.warmUp() }
                        OnDeviceState.Available
                    }
                    OnDeviceModelStatus.DOWNLOADABLE -> OnDeviceState.Downloadable
                    OnDeviceModelStatus.DOWNLOADING -> OnDeviceState.Downloading(null, null)
                    else -> OnDeviceState.Unavailable
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.w(TAG, "On-device status check failed", t)
            OnDeviceState.Failed(t.message ?: t.javaClass.simpleName)
        }
    }

    /**
     * Downloads the on-device model (user action from Settings; needs a connection once).
     * Progress is published on [onDevice]. Never throws.
     */
    suspend fun downloadOnDeviceModel() {
        if (!FirebaseInit.isAvailable) return
        downloadLock.withLock {
            try {
                val ext = modelFor(AiTask.STATUS_EXTRACT).onDeviceExtension
                if (ext == null) {
                    _onDevice.value = OnDeviceState.Unavailable
                    return
                }
                var total: Long? = null
                _onDevice.value = OnDeviceState.Downloading(0L, null)
                ext.download().collect { s ->
                    when (s) {
                        is DownloadStatus.DownloadStarted -> {
                            total = s.bytesToDownload
                            _onDevice.value = OnDeviceState.Downloading(0L, total)
                        }
                        is DownloadStatus.DownloadInProgress ->
                            _onDevice.value = OnDeviceState.Downloading(s.totalBytesDownloaded, total)
                        is DownloadStatus.DownloadCompleted -> _onDevice.value = OnDeviceState.Available
                        is DownloadStatus.DownloadFailed -> _onDevice.value = OnDeviceState.Failed("download failed")
                        else -> Unit
                    }
                }
                if (_onDevice.value is OnDeviceState.Downloading) refreshOnDeviceStatusUnlocked()
            } catch (e: CancellationException) {
                throw e
            } catch (t: Throwable) {
                Log.w(TAG, "On-device download failed", t)
                _onDevice.value = OnDeviceState.Failed(t.message ?: t.javaClass.simpleName)
            }
        }
    }

    private suspend fun refreshOnDeviceStatusUnlocked() {
        _onDevice.value = OnDeviceState.Unknown
        refreshOnDeviceStatus()
    }

    /** Drops cached models (e.g. after Remote Config changed `cloud_model`). */
    suspend fun resetModels() = modelLock.withLock { models.clear() }

    private suspend fun modelFor(task: AiTask): GenerativeModel = modelLock.withLock {
        val cloudModel = remoteConfig.config.value.cloudModel
        val mode = if (task.preferOnDevice) InferenceMode.PREFER_ON_DEVICE else InferenceMode.PREFER_IN_CLOUD
        val key = "$cloudModel|${task.preferOnDevice}|${task.maxOutputTokens}"
        models.getOrPut(key) {
            // Limited-use App Check tokens (replay protection), as on iOS and web.
            Firebase.ai(backend = GenerativeBackend.googleAI(), useLimitedUseAppCheckTokens = true).generativeModel(
                modelName = cloudModel,
                onDeviceConfig = OnDeviceConfig(mode = mode, maxOutputTokens = task.maxOutputTokens),
            )
        }
    }

    private fun isTransient(t: Throwable): Boolean {
        val text = "${t.javaClass.simpleName} ${t.message}".uppercase()
        return "BUSY" in text || "QUOTA" in text
    }

    private companion object {
        const val TAG = "IrisAi"
        const val TIMEOUT_MS = 45_000L
        val RETRY_DELAYS_MS = longArrayOf(600L, 1_500L)

        /** Removes ```json fences some models add despite instructions. */
        fun stripFences(raw: String): String {
            val s = raw.trim()
            if (!s.startsWith("```")) return s
            return s.removePrefix("```json").removePrefix("```JSON").removePrefix("```")
                .removeSuffix("```").trim()
        }
    }
}
