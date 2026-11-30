package app.iris.firebase

import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

/** Anonymous Firebase Auth. Null uid means signed out or Firebase unavailable (offline mode). */
class AuthRepo {
    private val _uid = MutableStateFlow<String?>(null)
    val uid: StateFlow<String?> = _uid.asStateFlow()

    private val auth: FirebaseAuth?
        get() = FirebaseInit.app?.let { runCatching { FirebaseAuth.getInstance(it) }.getOrNull() }

    init {
        auth?.let { a ->
            _uid.value = a.currentUser?.uid
            a.addAuthStateListener { _uid.value = it.currentUser?.uid }
        }
    }

    /** Signs in anonymously if needed. Returns the uid, or null when offline / not configured. Never throws. */
    suspend fun ensureSignedIn(): String? {
        val a = auth ?: return null
        a.currentUser?.uid?.let { _uid.value = it; return it }
        return try {
            val uid = withTimeoutOrNull(15_000) { a.signInAnonymously().await().user?.uid }
            _uid.value = uid
            uid
        } catch (e: CancellationException) {
            throw e
        } catch (t: Throwable) {
            Log.w("IrisAuth", "Anonymous sign-in failed", t)
            null
        }
    }
}
