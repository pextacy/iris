package app.iris

import android.content.Context
import android.util.Log
import androidx.compose.runtime.staticCompositionLocalOf
import app.iris.core.retrieval.GuidePack
import app.iris.firebase.Ai
import app.iris.firebase.AppCheck
import app.iris.firebase.AuthRepo
import app.iris.firebase.FirebaseInit
import app.iris.firebase.FirestoreRepo
import app.iris.firebase.GuidesVersionCheck
import app.iris.firebase.GuidesVersionStatus
import app.iris.firebase.PromptRepository
import app.iris.firebase.RemoteConfigRepo
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch

/**
 * Process-wide services for feature screens. Access from Compose with `LocalAppContainer.current`.
 *
 * Packaged assets (see app/build.gradle.kts):
 *  - guides/<lang>/pack.json      (lang = tr, en)
 *  - spec/remote-config.json, spec/prompts/<id>.json, spec/codec/schema.json, spec/codec/golden.json
 */
class AppContainer(context: Context) {
    val appContext: Context = context.applicationContext
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    val connectivity = Connectivity(appContext)
    val remoteConfig = RemoteConfigRepo(appContext)
    val auth = AuthRepo()
    val firestore = FirestoreRepo(auth)
    val ai = Ai(remoteConfig, connectivity)

    /** Prompt templates: Remote Config `prompt_<id>` when newer and valid, else the packaged spec/prompts. */
    val prompts = PromptRepository(
        promptsVersion = { remoteConfig.config.value.promptsVersion },
        remote = { key -> if (FirebaseInit.isAvailable) remoteConfig.rawString(key) else null },
        bundled = { id -> readAsset("spec/prompts/$id.json") },
    )

    /** True when this build has Firebase (google-services.json). False = offline mode. */
    val firebaseAvailable: Boolean get() = FirebaseInit.isAvailable

    private val _sharedText = MutableStateFlow<String?>(null)
    /** Text shared into Iris (ACTION_SEND), e.g. a forwarded SMS with a status code. Board consumes it. */
    val sharedText: StateFlow<String?> = _sharedText.asStateFlow()

    fun offerSharedText(text: String?) {
        if (!text.isNullOrBlank()) _sharedText.value = text
    }

    /** Returns and clears the pending shared text. */
    fun consumeSharedText(): String? = _sharedText.value.also { _sharedText.value = null }

    /** Reads a packaged text asset (UTF-8), or null if it is missing. */
    fun readAsset(path: String): String? = try {
        appContext.assets.open(path).bufferedReader(Charsets.UTF_8).use { it.readText() }
    } catch (t: Throwable) {
        Log.w("IrisAssets", "Asset not found: $path")
        null
    }

    /**
     * Prompt template <id> as raw JSON text in the spec/prompts format: the Remote Config `prompt_<id>` when
     * `prompts_version` is newer and it validates, otherwise the packaged spec/prompts/<id>.json.
     */
    fun readPrompt(id: String): String? = prompts.read(id)

    /** guides/<lang>/pack.json as raw JSON text. */
    fun readGuidePack(lang: String): String? = readAsset("guides/$lang/pack.json")

    private val bundledGuideVersions = HashMap<String, String?>()

    /** `version` of the guide pack packaged in this build for [lang] (cached), or null when missing. */
    fun bundledGuideVersion(lang: String): String? = synchronized(bundledGuideVersions) {
        bundledGuideVersions.getOrPut(lang) { GuidePack.parseOrNull(readGuidePack(lang))?.version?.ifBlank { null } }
    }

    /** Bundled guide packs (tr, en) compared with Remote Config `guides_version`. */
    fun guidesVersionStatus(): GuidesVersionStatus = GuidesVersionCheck.compareAll(
        GUIDE_LANGS.map { bundledGuideVersion(it) },
        remoteConfig.config.value.guidesVersion,
    )

    internal fun start() {
        scope.launch {
            // Values activated in an earlier session (thresholds, prompts_version, cloud_model) apply offline too;
            // load them before the first model is created so it uses the right cloud_model.
            remoteConfig.loadActivated()
            ai.refreshOnDeviceStatus()
        }
        if (!firebaseAvailable) return
        // Each time a connection appears: refresh config, sign in, recheck AI.
        scope.launch {
            connectivity.online.filter { it }.collect {
                val before = remoteConfig.config.value.cloudModel
                remoteConfig.refresh()
                if (remoteConfig.config.value.cloudModel != before) ai.resetModels()
                auth.ensureSignedIn()
                AppCheck.check()
            }
        }
    }
}

private val GUIDE_LANGS = listOf("tr", "en")

val LocalAppContainer = staticCompositionLocalOf<AppContainer> {
    error("LocalAppContainer not provided")
}
