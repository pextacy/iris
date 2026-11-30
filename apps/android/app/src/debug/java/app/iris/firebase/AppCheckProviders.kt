package app.iris.firebase

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory

/**
 * Debug builds: App Check debug provider.
 *
 * The provider generates a secret on first use and logs it ("Enter this debug secret into the allow list...").
 * Register it in the Firebase console, or type an already-registered token in Settings: it is copied into the
 * provider's own storage before the factory is installed.
 *
 * The storage names below mirror firebase-appcheck-debug internals (not public API) and are best effort:
 * if they change, the provider simply generates and logs its own secret again.
 */
internal object AppCheckProviders {
    const val IS_DEBUG_PROVIDER = true

    private const val PREFS_TEMPLATE = "com.google.firebase.appcheck.debug.store.%s"
    private const val DEBUG_SECRET_KEY = "com.google.firebase.appcheck.debug.DEBUG_SECRET"

    fun install(context: Context, app: FirebaseApp) {
        val userToken = DebugTokenStore.get(context)
        if (!userToken.isNullOrBlank()) {
            runCatching {
                prefs(context, app).edit().putString(DEBUG_SECRET_KEY, userToken).commit()
            }
        }
        FirebaseAppCheck.getInstance(app)
            .installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance())
    }

    fun activeDebugSecret(context: Context, app: FirebaseApp): String? =
        prefs(context, app).getString(DEBUG_SECRET_KEY, null)

    private fun prefs(context: Context, app: FirebaseApp) =
        context.getSharedPreferences(PREFS_TEMPLATE.format(app.persistenceKey), Context.MODE_PRIVATE)
}
