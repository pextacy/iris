package app.iris.firebase

import android.content.Context
import android.util.Log
import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

/** App Check state shown next to the AI status in Settings. */
enum class AppCheckState {
    /** No Firebase in this build: App Check off, cloud AI unavailable. */
    NOT_CONFIGURED,
    /** No token request or cloud call yet in this session. */
    NOT_CHECKED,
    /** A token was issued, or a cloud AI call succeeded (AI Logic enforces App Check). */
    OK,
    /** The provider could not issue a token (offline, or debug token not registered). */
    TOKEN_FAILED,
    /** Firebase rejected a cloud AI call because of App Check. */
    REJECTED,
}

/**
 * App Check for every Firebase AI Logic call (enforced by Firebase since 2026-11-02).
 *
 * Debug builds use the debug provider (src/debug), release builds Play Integrity (src/release); see
 * [AppCheckProviders]. A debug token can be typed into Settings at runtime: it is stored only on this device
 * and handed to the debug provider on the next launch. Tokens are never committed to the repo.
 */
object AppCheck {
    private const val TAG = "IrisAppCheck"

    private val _state = MutableStateFlow(AppCheckState.NOT_CHECKED)
    /** Session App Check state. Callers show [AppCheckState.NOT_CONFIGURED] themselves when Firebase is missing. */
    val state: StateFlow<AppCheckState> = _state.asStateFlow()

    internal fun markAccepted() { _state.value = AppCheckState.OK }

    internal fun markRejected() { _state.value = AppCheckState.REJECTED }

    /** True when this build uses the debug provider (debug builds). */
    val usesDebugProvider: Boolean get() = AppCheckProviders.IS_DEBUG_PROVIDER

    internal fun install(context: Context, app: FirebaseApp) {
        try {
            AppCheckProviders.install(context.applicationContext, app)
        } catch (t: Throwable) {
            Log.w(TAG, "App Check provider not installed; cloud calls will fail", t)
        }
    }

    /** The debug secret the debug provider currently uses, or null (release builds / not generated yet). */
    fun activeDebugSecret(context: Context): String? {
        val app = FirebaseInit.app ?: return null
        return try {
            AppCheckProviders.activeDebugSecret(context.applicationContext, app)
        } catch (t: Throwable) {
            null
        }
    }

    /** Token typed by the user in Settings (debug builds). Applied on the next app start. */
    fun userDebugToken(context: Context): String? = DebugTokenStore.get(context)

    fun setUserDebugToken(context: Context, token: String?) = DebugTokenStore.set(context, token)

    /** Tries to obtain an App Check token. False when Firebase is missing, offline, or the token is rejected. */
    suspend fun check(): Boolean {
        val app = FirebaseInit.app ?: return false.also { _state.value = AppCheckState.NOT_CONFIGURED }
        val ok = try {
            withTimeoutOrNull(10_000) {
                FirebaseAppCheck.getInstance(app).getAppCheckToken(false).await().token.isNotEmpty()
            } ?: false
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.w(TAG, "App Check token failed", t)
            false
        }
        _state.value = if (ok) AppCheckState.OK else AppCheckState.TOKEN_FAILED
        return ok
    }
}

/** Device-local storage for the user-entered App Check debug token. */
internal object DebugTokenStore {
    private const val PREFS = "iris_appcheck"
    private const val KEY = "user_debug_token"

    fun get(context: Context): String? =
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY, null)?.takeIf { it.isNotBlank() }

    fun set(context: Context, token: String?) {
        context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().apply {
            if (token.isNullOrBlank()) remove(KEY) else putString(KEY, token.trim())
        }.apply()
    }
}
