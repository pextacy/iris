package app.iris.firebase

import android.content.Context
import android.util.Log
import app.iris.BuildConfig
import com.google.firebase.FirebaseApp
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreSettings
import com.google.firebase.firestore.PersistentCacheSettings

/**
 * Optional Firebase bootstrap.
 *
 * Firebase is configured only when the owner drops `app/google-services.json` in place (the Gradle build then
 * applies the google-services plugin). Without it [app] stays null, [isAvailable] is false and every repo in
 * this package degrades to "cloud unavailable" while the offline features keep working.
 */
object FirebaseInit {
    private const val TAG = "IrisFirebase"

    @Volatile
    var app: FirebaseApp? = null
        private set

    val isAvailable: Boolean get() = app != null

    /** Safe to call repeatedly; never throws. Returns true when Firebase is usable. */
    @Synchronized
    fun init(context: Context): Boolean {
        if (app != null) return true
        if (!BuildConfig.FIREBASE_CONFIGURED) {
            Log.i(TAG, "No google-services.json in this build: offline mode.")
            return false
        }
        val initialized = try {
            FirebaseApp.getApps(context).firstOrNull() ?: FirebaseApp.initializeApp(context)
        } catch (t: Throwable) {
            Log.w(TAG, "Firebase init failed, continuing offline", t)
            null
        } ?: return false

        // App Check must be installed before any other Firebase product issues a request.
        AppCheck.install(context, initialized)
        configureFirestore(initialized)
        app = initialized
        return true
    }

    private fun configureFirestore(app: FirebaseApp) {
        try {
            // Offline persistence keeps the family board on the device and syncs on reconnect.
            FirebaseFirestore.getInstance(app).firestoreSettings = FirebaseFirestoreSettings.Builder()
                .setLocalCacheSettings(PersistentCacheSettings.newBuilder().build())
                .build()
        } catch (t: Throwable) {
            Log.w(TAG, "Firestore settings not applied", t)
        }
    }
}
