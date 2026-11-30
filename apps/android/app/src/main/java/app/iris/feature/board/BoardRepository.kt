package app.iris.feature.board

import android.util.Log
import app.iris.AppContainer
import app.iris.core.board.Board
import app.iris.core.board.BoardCodeError
import app.iris.core.board.BoardCodec
import app.iris.core.board.BoardDecodeResult
import app.iris.core.board.BoardEntry
import app.iris.core.board.BoardOrigin
import app.iris.core.board.BoardScanResult
import app.iris.core.board.BoardTime
import app.iris.core.board.PersonHistory
import app.iris.firebase.FamilyStatus
import app.iris.firebase.WriteResult
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Everything the board keeps on this phone. Persisted as one JSON file, so the board works fully offline. */
@Serializable
data class BoardSnapshot(
    val version: Int = 1,
    val entries: List<BoardEntry> = emptyList(),
    val history: Map<String, PersonHistory> = emptyMap(),
    /** Joined family (the Firestore doc id is the invite secret). Null = local board only. */
    val familyId: String? = null,
    val familyName: String? = null,
    /** Also write statuses pasted from SMS to the family board, so relatives see them too. */
    val shareReceived: Boolean = true,
    /** The user's own latest status code (canonical). */
    val myCode: String? = null,
)

/** Result of publishing the user's own status. */
sealed interface PublishOutcome {
    /** Saved on this phone; no family joined. */
    data object LocalOnly : PublishOutcome
    data object Synced : PublishOutcome
    /** Saved on this phone and queued; Firestore sends it when a connection appears. */
    data object Queued : PublishOutcome
    /** The family board already had a newer status for this person (latest time wins). */
    data object KeptNewer : PublishOutcome
    /** Saved locally; cloud is unavailable in this build or right now. */
    data object CloudUnavailable : PublishOutcome
    data class Failed(val message: String) : PublishOutcome
    data class Invalid(val error: BoardCodeError) : PublishOutcome
}

sealed interface FamilyOutcome {
    data class Ok(val familyId: String) : FamilyOutcome
    data object BadId : FamilyOutcome
    /** No Firebase in this build, or sign-in impossible right now (needs a connection once). */
    data object CloudUnavailable : FamilyOutcome
    data object Failed : FamilyOutcome
}

/** Atomic JSON file store for [BoardSnapshot]. */
private class BoardStore(private val file: File) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val mutex = Mutex()
    private val _state = MutableStateFlow(load())
    val state: StateFlow<BoardSnapshot> = _state.asStateFlow()

    private fun load(): BoardSnapshot = try {
        if (file.exists()) json.decodeFromString(BoardSnapshot.serializer(), file.readText(Charsets.UTF_8)) else BoardSnapshot()
    } catch (t: Throwable) {
        Log.w(TAG, "Board file unreadable, starting empty", t)
        BoardSnapshot()
    }

    suspend fun update(transform: (BoardSnapshot) -> BoardSnapshot): BoardSnapshot = mutex.withLock {
        val before = _state.value
        val after = transform(before)
        if (after != before) {
            _state.value = after
            withContext(Dispatchers.IO) { save(after) }
        }
        after
    }

    private fun save(s: BoardSnapshot) {
        try {
            file.parentFile?.mkdirs()
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(json.encodeToString(BoardSnapshot.serializer(), s), Charsets.UTF_8)
            if (!tmp.renameTo(file)) {
                file.delete()
                tmp.renameTo(file)
            }
        } catch (t: Throwable) {
            Log.w(TAG, "Could not save board", t)
        }
    }
}

/**
 * Family board state: local JSON board (always), plus Firestore sync when a family is joined and Firebase is
 * available. Obtain with [BoardRepository.get]. Other features (e.g. the composer) may call [publishOwn] after
 * the user sends their status so it appears on the board and syncs to the family.
 */
class BoardRepository private constructor(private val container: AppContainer) {
    private val store = BoardStore(File(container.appContext.filesDir, "board/board.json"))
    val state: StateFlow<BoardSnapshot> = store.state

    private val _busy = MutableStateFlow(false)
    /** True while a family create/join/leave call is running. */
    val busy: StateFlow<Boolean> = _busy.asStateFlow()

    init {
        observeFamily()
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    private fun observeFamily() {
        container.scope.launch {
            // Keyed on the uid too: a listener started before sign-in (or under a previous uid) is rejected by the
            // rules and Firestore never retries it, so it is restarted when the signed-in user changes.
            combine(state.map { it.familyId }, container.auth.uid) { id, uid -> id to uid }
                .distinctUntilChanged()
                .flatMapLatest { (id, _) -> if (id == null) emptyFlow<List<FamilyStatus>>() else container.firestore.observeStatuses(id) }
                .collect { rows -> mergeRemote(rows) }
        }
    }

    /** Remote rows are data from other devices: their codes are re-decoded and only valid ones are merged. */
    private suspend fun mergeRemote(rows: List<FamilyStatus>) {
        if (rows.isEmpty()) return
        val myDocId = container.auth.uid.value?.let { ownUnnamedDocId(it) }
        val incoming = rows.mapNotNull { r ->
            // My own unnamed status is already on the board locally (under its anon-<crc> key).
            if (r.personKey == myDocId) return@mapNotNull null
            Board.entryFromCode(r.code, BoardOrigin.FIRESTORE)?.let { e ->
                // Unnamed rows keep the document id (e.g. "u-<uid>", written by iOS/Android for their own
                // status), so each update replaces the previous row instead of adding one per CRC (web/iOS parity).
                val keyed = if (e.name == null) e.copy(personKey = r.personKey) else e
                keyed.copy(updatedBy = r.updatedBy, pending = r.pending)
            }
        }
        if (incoming.isEmpty()) return
        val byCode = incoming.associateBy { it.personKey to BoardCodec.asciiUpper(it.code) }
        store.update { s ->
            val merged = Board.mergeWithHistory(s.entries, incoming, s.history)
            // Same status already on the board (tie keeps it): refresh its sync flags from the server copy.
            val entries = merged.entries.map { e ->
                byCode[e.personKey to BoardCodec.asciiUpper(e.code)]?.let { r ->
                    e.copy(pending = r.pending, updatedBy = r.updatedBy ?: e.updatedBy)
                } ?: e
            }
            s.copy(entries = entries, history = merged.history)
        }
    }

    private fun nowIso(): String = BoardTime.isoSeconds(System.currentTimeMillis())

    /**
     * Scans pasted or shared text for status codes and merges valid ones (latest time wins). Invalid codes are
     * returned for display and never merged. When a family is joined and [BoardSnapshot.shareReceived] is on,
     * newly winning rows are also written to the family board.
     */
    suspend fun pasteText(text: String, origin: BoardOrigin = BoardOrigin.SMS): BoardScanResult {
        var result: BoardScanResult? = null
        val after = store.update { s ->
            val r = Board.scanText(text, s.entries, s.history, origin, nowIso())
            result = r
            s.copy(entries = r.entries, history = r.history)
        }
        val scan = result ?: Board.scanText(text, origin = origin)
        val familyId = after.familyId
        if (familyId != null && after.shareReceived) {
            val winners = scan.found.map { it.entry }
                .filter { f -> after.entries.any { it.personKey == f.personKey && BoardCodec.asciiUpper(it.code) == BoardCodec.asciiUpper(f.code) } }
                .distinctBy { it.personKey }
            container.scope.launch { winners.forEach { push(familyId, it) } }
        }
        return scan
    }

    /** Records the user's own status code on the board and, if a family is joined, publishes it. */
    suspend fun publishOwn(code: String): PublishOutcome {
        val decoded = BoardCodec.decodeFirst(code)
        if (decoded is BoardDecodeResult.Err) return PublishOutcome.Invalid(decoded.error)
        val d = (decoded as BoardDecodeResult.Ok).decoded
        val entry = Board.entryFromFields(d.fields, d.code, BoardOrigin.MANUAL, nowIso())
        val after = store.update { s ->
            val merged = Board.mergeWithHistory(s.entries, listOf(entry), s.history)
            s.copy(entries = merged.entries, history = merged.history, myCode = d.code)
        }
        val familyId = after.familyId ?: return PublishOutcome.LocalOnly
        if (!container.firebaseAvailable) return PublishOutcome.CloudUnavailable
        return when (val w = push(familyId, entry, mine = true)) {
            WriteResult.Ok -> PublishOutcome.Synced
            WriteResult.Queued -> PublishOutcome.Queued
            WriteResult.KeptNewer -> PublishOutcome.KeptNewer
            WriteResult.Unavailable -> PublishOutcome.CloudUnavailable
            is WriteResult.Failed -> PublishOutcome.Failed(w.message)
        }
    }

    /**
     * [mine]: the user's own status. When it is unnamed its key would be "anon-<crc>", which changes with every
     * update, so it is written under the stable id "u-<uid>" instead (same as iOS BoardFamilySync.publish).
     */
    private suspend fun push(familyId: String, e: BoardEntry, mine: Boolean = false): WriteResult = try {
        val uid = if (mine && e.personKey.startsWith("anon-")) container.auth.ensureSignedIn() else null
        container.firestore.putStatus(
            familyId,
            FamilyStatus(
                personKey = uid?.let { ownUnnamedDocId(it) } ?: e.personKey,
                code = e.code,
                state = e.state,
                people = e.people,
                injured = e.injured,
                building = e.building,
                needs = e.needs,
                geohash = e.geohash,
                t = e.t,
                name = e.name.orEmpty(),
            ),
        )
    } catch (c: CancellationException) {
        throw c
    } catch (t: Throwable) {
        WriteResult.Failed(t.message ?: t.javaClass.simpleName)
    }

    suspend fun createFamily(name: String): FamilyOutcome = familyCall {
        if (!container.firebaseAvailable) return@familyCall FamilyOutcome.CloudUnavailable
        val id = container.firestore.createFamily(name.ifBlank { "Iris" }) ?: return@familyCall FamilyOutcome.CloudUnavailable
        store.update { it.copy(familyId = id, familyName = name.trim().take(60).ifBlank { null }) }
        afterJoin(id)
        FamilyOutcome.Ok(id)
    }

    suspend fun joinFamily(input: String): FamilyOutcome = familyCall {
        val id = extractFamilyId(input) ?: return@familyCall FamilyOutcome.BadId
        if (!container.firebaseAvailable) return@familyCall FamilyOutcome.CloudUnavailable
        if (container.auth.ensureSignedIn() == null) return@familyCall FamilyOutcome.CloudUnavailable
        if (!container.firestore.joinFamily(id)) return@familyCall FamilyOutcome.Failed
        store.update { it.copy(familyId = id, familyName = null) }
        afterJoin(id)
        FamilyOutcome.Ok(id)
    }

    /** Leaves the family online when possible; the local board is kept either way. */
    suspend fun leaveFamily(): Boolean = familyCall {
        val id = state.value.familyId ?: return@familyCall true
        val remoteOk = container.firebaseAvailable && container.firestore.leaveFamily(id)
        store.update { it.copy(familyId = null, familyName = null) }
        remoteOk
    }

    private fun afterJoin(familyId: String) {
        val mine = state.value.myCode?.let { Board.entryFromCode(it, BoardOrigin.MANUAL) } ?: return
        container.scope.launch { push(familyId, mine, mine = true) }
    }

    suspend fun setShareReceived(on: Boolean) {
        store.update { it.copy(shareReceived = on) }
    }

    /** Removes one row from this phone's board (not from the family board). */
    suspend fun removeEntry(personKey: String) {
        store.update { s -> s.copy(entries = s.entries.filterNot { it.personKey == personKey }, history = s.history - personKey) }
    }

    suspend fun clearLocal() {
        store.update { s -> s.copy(entries = emptyList(), history = emptyMap()) }
    }

    private suspend fun <T> familyCall(block: suspend () -> T): T {
        _busy.value = true
        return try {
            block()
        } finally {
            _busy.value = false
        }
    }

    companion object {
        @Volatile private var instance: BoardRepository? = null

        fun get(container: AppContainer): BoardRepository =
            instance ?: synchronized(this) { instance ?: BoardRepository(container).also { instance = it } }

        /** Firestore doc id for the user's own unnamed status (matches iOS "u-<uid>"). */
        fun ownUnnamedDocId(uid: String): String = "u-$uid"

        /** Marker used in shared invite texts: "IRIS-FAMILY:<id>". */
        const val INVITE_PREFIX = "IRIS-FAMILY:"
        private val INVITE_RE = Regex("IRIS-FAMILY:\\s*([A-Za-z0-9]{12,40})", RegexOption.IGNORE_CASE)
        private val ID_TOKEN = Regex("(?<![A-Za-z0-9])[A-Za-z0-9]{12,40}(?![A-Za-z0-9])")

        /**
         * Accepts a bare family id or a shared invite text containing "IRIS-FAMILY:<id>". Without the marker the
         * input must be a single id-like token (Firestore auto ids are 20 chars).
         */
        fun extractFamilyId(input: String): String? {
            INVITE_RE.find(input)?.let { return it.groupValues[1] }
            val tokens = ID_TOKEN.findAll(input.trim()).map { it.value }.toList()
            return tokens.singleOrNull()
        }

        /** The family id of a marked invite ("IRIS-FAMILY:<id>") inside [text], or null. A bare id does not count. */
        fun inviteIdIn(text: String): String? = INVITE_RE.find(text)?.groupValues?.get(1)

        /**
         * Invite text the user can send (system share sheet): the intro, a tappable iris://family link that opens
         * Iris with the code prefilled, and the "IRIS-FAMILY:<id>" marker for pasting. The id is the secret:
         * share only with family.
         */
        fun inviteText(familyId: String, intro: String): String =
            "$intro\n${BoardLinks.familyLink(familyId)}\n$INVITE_PREFIX$familyId"
    }
}

private const val TAG = "IrisBoard"
