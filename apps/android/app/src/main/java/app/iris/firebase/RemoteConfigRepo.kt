package app.iris.firebase

import android.content.Context
import android.util.Log
import com.google.firebase.remoteconfig.FirebaseRemoteConfig
import com.google.firebase.remoteconfig.FirebaseRemoteConfigSettings
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** Typed view of the Remote Config keys (defaults in spec/remote-config.json). */
data class IrisConfig(
    val guidesVersion: String,
    val retrievalThreshold: Double,
    val retrievalTopK: Int,
    val retrievalMinMatchedTerms: Int,
    val retrievalMinCoverage: Double,
    val triageCloudBatchThreshold: Int,
    val cloudModel: String,
    val promptsVersion: String,
    val featureDigest: Boolean,
    val featureTranslate: Boolean,
) {
    companion object {
        const val GUIDES_VERSION = "guides_version"
        const val RETRIEVAL_THRESHOLD = "retrieval_threshold"
        const val RETRIEVAL_TOP_K = "retrieval_top_k"
        const val RETRIEVAL_MIN_MATCHED_TERMS = "retrieval_min_matched_terms"
        const val RETRIEVAL_MIN_COVERAGE = "retrieval_min_coverage"
        const val TRIAGE_CLOUD_BATCH_THRESHOLD = "triage_cloud_batch_threshold"
        const val CLOUD_MODEL = "cloud_model"
        const val PROMPTS_VERSION = "prompts_version"
        const val FEATURE_DIGEST = "feature_digest"
        const val FEATURE_TRANSLATE = "feature_translate"

        /** Used only if the packaged spec/remote-config.json asset cannot be read. */
        internal val BUILT_IN: Map<String, Any> = mapOf(
            GUIDES_VERSION to "2026.11.18",
            RETRIEVAL_THRESHOLD to 1.5,
            RETRIEVAL_TOP_K to 3L,
            RETRIEVAL_MIN_MATCHED_TERMS to 2L,
            RETRIEVAL_MIN_COVERAGE to 0.5,
            TRIAGE_CLOUD_BATCH_THRESHOLD to 200L,
            CLOUD_MODEL to "gemini-3.5-flash-lite",
            PROMPTS_VERSION to "1",
            FEATURE_DIGEST to true,
            FEATURE_TRANSLATE to true,
        )

        internal fun fromMap(m: Map<String, Any>): IrisConfig {
            fun str(k: String) = (m[k] ?: BUILT_IN[k]).toString()
            fun num(k: String) = ((m[k] ?: BUILT_IN[k]) as? Number)?.toDouble()
                ?: (m[k] as? String)?.toDoubleOrNull() ?: (BUILT_IN[k] as Number).toDouble()
            fun bool(k: String) = when (val v = m[k] ?: BUILT_IN[k]) {
                is Boolean -> v
                is String -> v.equals("true", ignoreCase = true)
                else -> BUILT_IN[k] as Boolean
            }
            // Retrieval values are rounded and clamped like the web desk (guide/answer.ts retrievalOptions), so a
            // bad Remote Config value (top_k 0, coverage 7, NaN) can never switch guide answers off or open them up.
            fun clamped(k: String, min: Double, max: Double): Double {
                val v = num(k)
                return if (v.isFinite()) v.coerceIn(min, max) else (BUILT_IN[k] as Number).toDouble()
            }
            return IrisConfig(
                guidesVersion = str(GUIDES_VERSION),
                retrievalThreshold = clamped(RETRIEVAL_THRESHOLD, 0.0, 100.0),
                retrievalTopK = Math.round(clamped(RETRIEVAL_TOP_K, 1.0, 5.0)).toInt(),
                retrievalMinMatchedTerms = Math.round(clamped(RETRIEVAL_MIN_MATCHED_TERMS, 0.0, 20.0)).toInt(),
                retrievalMinCoverage = clamped(RETRIEVAL_MIN_COVERAGE, 0.0, 1.0),
                triageCloudBatchThreshold = num(TRIAGE_CLOUD_BATCH_THRESHOLD).toInt(),
                cloudModel = str(CLOUD_MODEL).ifBlank { BUILT_IN[CLOUD_MODEL] as String },
                promptsVersion = str(PROMPTS_VERSION),
                featureDigest = bool(FEATURE_DIGEST),
                featureTranslate = bool(FEATURE_TRANSLATE),
            )
        }
    }
}

/**
 * Remote Config with offline defaults. [config] is always populated from the packaged defaults first, then
 * replaced by fetched values when Firebase is configured and a fetch succeeds. Fetch errors are swallowed.
 */
class RemoteConfigRepo(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    val defaults: Map<String, Any> = loadDefaults(context)

    private val _config = MutableStateFlow(IrisConfig.fromMap(defaults))
    val config: StateFlow<IrisConfig> = _config.asStateFlow()

    private val _lastFetchOk = MutableStateFlow(false)
    val lastFetchOk: StateFlow<Boolean> = _lastFetchOk.asStateFlow()

    private val _lastCheckMillis = MutableStateFlow(prefs.getLong(KEY_LAST_CHECK, 0L).takeIf { it > 0L })
    /**
     * Wall-clock time (ms) of the last successful Remote Config fetch, i.e. the last time `guides_version` and
     * `prompts_version` were checked against the server. Persisted on the device; null = never checked.
     */
    val lastCheckMillis: StateFlow<Long?> = _lastCheckMillis.asStateFlow()

    @Volatile
    private var defaultsApplied = false

    private val rc: FirebaseRemoteConfig?
        get() = FirebaseInit.app?.let { runCatching { FirebaseRemoteConfig.getInstance(it) }.getOrNull() }

    private suspend fun applyDefaults(rc: FirebaseRemoteConfig) {
        if (defaultsApplied) return
        rc.setConfigSettingsAsync(
            FirebaseRemoteConfigSettings.Builder().setMinimumFetchIntervalInSeconds(3600).build()
        ).await()
        rc.setDefaultsAsync(defaults).await()
        defaultsApplied = true
    }

    /**
     * Publishes the values activated in an earlier session (kept on disk by the SDK) without any network, so
     * thresholds, prompts_version and cloud_model from the last successful fetch also apply when the app starts
     * offline. Never throws.
     */
    suspend fun loadActivated() {
        val rc = rc ?: return
        try {
            applyDefaults(rc)
            withTimeoutOrNull(5_000) { rc.ensureInitialized().await() }
            publish(rc)
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.i("IrisRemoteConfig", "Activated Remote Config not loaded; using defaults (${t.message})")
        }
    }

    /** Applies defaults and fetches once. Safe offline; never throws. */
    suspend fun refresh() {
        val rc = rc ?: return
        try {
            if (!defaultsApplied) {
                applyDefaults(rc)
                publish(rc)
            }
            val ok = withTimeoutOrNull(15_000) { rc.fetchAndActivate().await(); true } ?: false
            _lastFetchOk.value = ok
            if (ok) recordCheck(System.currentTimeMillis())
            publish(rc)
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.i("IrisRemoteConfig", "Remote Config fetch failed; using defaults (${t.message})")
        }
    }

    /** Raw string value for keys not modelled in [IrisConfig] (falls back to the packaged default). */
    fun rawString(key: String): String? =
        rc?.let { runCatching { it.getString(key) }.getOrNull()?.takeIf { s -> s.isNotEmpty() } }
            ?: defaults[key]?.toString()

    private fun recordCheck(now: Long) {
        _lastCheckMillis.value = now
        runCatching { prefs.edit().putLong(KEY_LAST_CHECK, now).apply() }
    }

    private fun publish(rc: FirebaseRemoteConfig) {
        val m = defaults.keys.associateWith { key ->
            val v = rc.getValue(key)
            val typed: Any = when (defaults[key]) {
                is Boolean -> v.asBoolean()
                is Number -> v.asDouble() // fromMap narrows integer keys
                else -> v.asString()
            }
            typed
        }
        _config.value = IrisConfig.fromMap(m)
    }

    private companion object {
        const val ASSET = "spec/remote-config.json"
        const val PREFS = "iris_remote_config"
        const val KEY_LAST_CHECK = "last_check_ms"

        fun loadDefaults(context: Context): Map<String, Any> = try {
            val json = JSONObject(context.assets.open(ASSET).bufferedReader().use { it.readText() })
            val out = LinkedHashMap<String, Any>()
            for (key in json.keys()) {
                out[key] = when (val v = json.get(key)) {
                    is Int -> v.toLong()
                    is Long -> v
                    is Number -> v.toDouble()
                    is Boolean -> v
                    else -> v.toString()
                }
            }
            // Keep any key the asset forgot.
            IrisConfig.BUILT_IN.forEach { (k, v) -> out.putIfAbsent(k, v) }
            out
        } catch (t: Throwable) {
            Log.w("IrisRemoteConfig", "Could not read $ASSET; using built-in defaults", t)
            IrisConfig.BUILT_IN
        }
    }
}
