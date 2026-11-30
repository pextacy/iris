package app.iris.feature.prepare

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.consumeAsFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import java.io.File

/**
 * Local JSON store for Prepare (files/prepare/state.json). Works fully offline.
 *
 * Updates apply to [state] synchronously (so text fields stay in step) and are written to disk on a background
 * thread; bursts of edits are conflated into the latest snapshot. Writes go to a temp file and are renamed into
 * place so a crash never leaves a half-written plan.
 */
class PrepareStore private constructor(context: Context) {
    private val dir = File(context.applicationContext.filesDir, "prepare")
    private val file = File(dir, "state.json")
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val writes = Channel<PrepareState>(Channel.CONFLATED)

    private val _state = MutableStateFlow(load())
    val state: StateFlow<PrepareState> = _state.asStateFlow()

    init {
        scope.launch { writes.consumeAsFlow().collect(::write) }
    }

    /** Applies [change] to the whole state. */
    fun update(change: (PrepareState) -> PrepareState) {
        _state.update(change)
        writes.trySend(_state.value)
    }

    /** Applies [change] to the plan and stamps `updatedAt` (used for latest-wins sync). */
    fun updatePlan(change: (HouseholdPlan) -> HouseholdPlan) = update { s ->
        val changed = change(s.plan)
        if (changed == s.plan) s else s.copy(plan = changed.copy(updatedAt = nowIso()))
    }

    private fun load(): PrepareState = try {
        if (file.exists()) json.decodeFromString(PrepareState.serializer(), file.readText(Charsets.UTF_8))
        else PrepareState()
    } catch (t: Throwable) {
        Log.w(TAG, "Prepare state unreadable, starting fresh", t)
        // Keep the unreadable file for inspection instead of silently overwriting it.
        runCatching { file.copyTo(File(dir, "state.corrupt.json"), overwrite = true) }
        PrepareState()
    }

    private fun write(s: PrepareState) {
        try {
            dir.mkdirs()
            val tmp = File(dir, "state.json.tmp")
            tmp.writeText(json.encodeToString(PrepareState.serializer(), s), Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.delete()
                if (!tmp.renameTo(file)) Log.w(TAG, "Could not move prepare state into place")
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Could not save prepare state", t)
        }
    }

    companion object {
        private const val TAG = "IrisPrepare"

        internal val json = Json {
            ignoreUnknownKeys = true
            encodeDefaults = true
            explicitNulls = false
        }

        @Volatile
        private var instance: PrepareStore? = null

        fun get(context: Context): PrepareStore =
            instance ?: synchronized(this) { instance ?: PrepareStore(context).also { instance = it } }
    }
}
