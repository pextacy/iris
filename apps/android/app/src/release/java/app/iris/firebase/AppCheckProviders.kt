package app.iris.firebase

import android.content.Context
import com.google.firebase.FirebaseApp
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory

/** Release builds: Play Integrity. Debug tokens do not apply. */
internal object AppCheckProviders {
    const val IS_DEBUG_PROVIDER = false

    fun install(context: Context, app: FirebaseApp) {
        FirebaseAppCheck.getInstance(app)
            .installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance())
    }

    @Suppress("UNUSED_PARAMETER")
    fun activeDebugSecret(context: Context, app: FirebaseApp): String? = null
}
