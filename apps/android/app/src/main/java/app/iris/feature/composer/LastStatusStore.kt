package app.iris.feature.composer

import android.content.Context
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * My last prepared status, saved on this phone when the user sends, copies or shares it.
 * The family board reads it to show "me" (`LastStatusStore.get(context).last`); nothing is uploaded from here.
 *
 * Fields mirror the Firestore status doc (families/{id}/statuses/{personKey}) minus server-side fields, so the
 * board can call FirestoreRepo.putStatus with them once the user is in a family.
 */
@Serializable
data class LastStatus(
    /** The full Iris code (`I1|...|C..`). */
    val code: String,
    /** The SMS body that was prepared (`<code> <human line>`). */
    val smsBody: String,
    val state: String,
    val people: Int? = null,
    val injured: Int? = null,
    val building: Int? = null,
    /** Canonical needs string, e.g. "WE" (may be empty). */
    val needs: String = "",
    /** Present only when the user added location. */
    val geohash: String? = null,
    /** UTC ISO minute from the code (`YYYY-MM-DDTHH:mm:00Z`). */
    val t: String,
    val name: String? = null,
    /** "on-device" | "cloud" | "unknown" | "manual". */
    val source: String,
    /** Epoch millis when saved. */
    val savedAt: Long,
)

class LastStatusStore private constructor(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    private val _last = MutableStateFlow(read())
    val last: StateFlow<LastStatus?> = _last.asStateFlow()

    fun save(status: LastStatus) {
        try {
            prefs.edit().putString(KEY, json.encodeToString(LastStatus.serializer(), status)).apply()
        } catch (t: Throwable) {
            Log.w(TAG, "Could not save last status", t)
        }
        _last.value = status
    }

    fun clear() {
        prefs.edit().remove(KEY).apply()
        _last.value = null
    }

    private fun read(): LastStatus? = try {
        prefs.getString(KEY, null)?.let { json.decodeFromString(LastStatus.serializer(), it) }
    } catch (t: Throwable) {
        Log.w(TAG, "Stored last status unreadable", t)
        null
    }

    companion object {
        private const val PREFS = "iris_composer"
        private const val KEY = "last_status"
        private const val TAG = "IrisComposer"

        @Volatile private var instance: LastStatusStore? = null

        fun get(context: Context): LastStatusStore =
            instance ?: synchronized(this) { instance ?: LastStatusStore(context).also { instance = it } }
    }
}
