package app.iris.firebase

import android.util.Log
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

/**
 * One family-board row: families/{familyId}/statuses/{personKey}.
 *
 * [t] is the status time as UTC ISO `YYYY-MM-DDTHH:MM:SSZ` (optionally with .mmm). people/injured/building are
 * null when unknown and are then left out of the document. [geohash] is present only if the user added location.
 */
data class FamilyStatus(
    val personKey: String,
    val code: String,
    val state: String,
    val people: Int?,
    val injured: Int?,
    val building: Int?,
    val needs: String,
    val geohash: String?,
    val t: String,
    val name: String,
    val updatedBy: String? = null,
    /** True while the write is only in the local cache (not yet acknowledged by the server). */
    val pending: Boolean = false,
)

sealed interface WriteResult {
    data object Ok : WriteResult
    /** Written to the local cache; Firestore syncs it when a connection appears. */
    data object Queued : WriteResult
    /** The server already holds a newer status (latest T wins). Not an error. */
    data object KeptNewer : WriteResult
    data object Unavailable : WriteResult
    data class Failed(val message: String) : WriteResult
}

/**
 * Family board sync with offline persistence (configured in [FirebaseInit]).
 * Every call degrades gracefully when Firebase is missing or the user is signed out.
 */
class FirestoreRepo(private val auth: AuthRepo) {
    private val db: FirebaseFirestore?
        get() = FirebaseInit.app?.let { runCatching { FirebaseFirestore.getInstance(it) }.getOrNull() }

    /** Creates a family with an auto-generated id (the id is the invite secret). Returns the id or null. */
    suspend fun createFamily(name: String): String? {
        val db = db ?: return null
        val uid = auth.ensureSignedIn() ?: return null
        return guarded(null) {
            val ref = db.collection(FAMILIES).document()
            val task = ref.set(
                mapOf(
                    "name" to name.trim().take(60),
                    "createdAt" to FieldValue.serverTimestamp(),
                    "members" to listOf(uid),
                )
            )
            withTimeoutOrNull(WRITE_ACK_MS) { task.await() }
            ref.id
        }
    }

    /** Joins by adding exactly the caller's uid (the only change the rules allow a non-member). */
    suspend fun joinFamily(familyId: String): Boolean {
        val db = db ?: return false
        val uid = auth.ensureSignedIn() ?: return false
        return guarded(false) {
            val task = db.collection(FAMILIES).document(familyId.trim())
                .update("members", FieldValue.arrayUnion(uid))
            withTimeoutOrNull(WRITE_ACK_MS) { task.await() }
            true
        }
    }

    /** Leaves the family; the last member deletes it instead. */
    suspend fun leaveFamily(familyId: String): Boolean {
        val db = db ?: return false
        val uid = auth.ensureSignedIn() ?: return false
        return guarded(false) {
            val ref = db.collection(FAMILIES).document(familyId)
            val members = (ref.get().await().get("members") as? List<*>)?.filterIsInstance<String>().orEmpty()
            val task = if (members.size <= 1) ref.delete() else ref.update("members", FieldValue.arrayRemove(uid))
            withTimeoutOrNull(WRITE_ACK_MS) { task.await() }
            true
        }
    }

    /** Live board rows from cache and server. Emits an empty flow when Firebase is unavailable. */
    fun observeStatuses(familyId: String): Flow<List<FamilyStatus>> {
        val db = db ?: return emptyFlow()
        return callbackFlow {
            val reg = db.collection(FAMILIES).document(familyId).collection(STATUSES)
                .addSnapshotListener { snap, err ->
                    if (err != null) {
                        Log.w(TAG, "Board listener error: ${err.code}")
                        return@addSnapshotListener
                    }
                    trySend(snap?.documents?.mapNotNull(::toStatus).orEmpty())
                }
            awaitClose { reg.remove() }
        }
    }

    /**
     * Writes a status (full document, no merge). The rules reject an older `t`; that case returns
     * [WriteResult.KeptNewer]. Offline writes return [WriteResult.Queued] after a short wait.
     */
    suspend fun putStatus(familyId: String, status: FamilyStatus): WriteResult {
        val db = db ?: return WriteResult.Unavailable
        val uid = auth.ensureSignedIn() ?: return WriteResult.Unavailable
        val doc = buildMap<String, Any> {
            put("code", status.code)
            put("state", status.state)
            status.people?.let { put("people", it.toLong()) }
            status.injured?.let { put("injured", it.toLong()) }
            status.building?.let { put("building", it.toLong()) }
            put("needs", status.needs)
            status.geohash?.let { put("geohash", it) } // omitted entirely without user-added location
            put("t", status.t)
            put("name", status.name)
            put("updatedBy", uid)
            put("updatedAt", FieldValue.serverTimestamp())
        }
        return try {
            val task = db.collection(FAMILIES).document(familyId)
                .collection(STATUSES).document(status.personKey).set(doc)
            if (withTimeoutOrNull(WRITE_ACK_MS) { task.await() } != null) WriteResult.Ok else WriteResult.Queued
        } catch (e: CancellationException) {
            throw e
        } catch (e: FirebaseFirestoreException) {
            if (e.code == FirebaseFirestoreException.Code.PERMISSION_DENIED) WriteResult.KeptNewer
            else WriteResult.Failed(e.code.name)
        } catch (t: Throwable) {
            WriteResult.Failed(t.message ?: t.javaClass.simpleName)
        }
    }

    private fun toStatus(d: DocumentSnapshot): FamilyStatus? = try {
        FamilyStatus(
            personKey = d.id,
            code = d.getString("code") ?: return null,
            state = d.getString("state") ?: "U",
            people = d.getLong("people")?.toInt(),
            injured = d.getLong("injured")?.toInt(),
            building = d.getLong("building")?.toInt(),
            needs = d.getString("needs").orEmpty(),
            geohash = d.getString("geohash"),
            t = d.getString("t") ?: return null,
            name = d.getString("name").orEmpty(),
            updatedBy = d.getString("updatedBy"),
            pending = d.metadata.hasPendingWrites(),
        )
    } catch (t: Throwable) {
        null
    }

    private suspend fun <T> guarded(fallback: T, block: suspend () -> T): T = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (t: Throwable) {
        Log.w(TAG, "Firestore call failed", t)
        fallback
    }

    private companion object {
        const val TAG = "IrisFirestore"
        const val FAMILIES = "families"
        const val STATUSES = "statuses"
        /** Offline writes never get a server ack; after this the write is treated as queued locally. */
        const val WRITE_ACK_MS = 4_000L
    }
}
