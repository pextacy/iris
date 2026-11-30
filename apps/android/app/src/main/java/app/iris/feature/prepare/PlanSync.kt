package app.iris.feature.prepare

import android.util.Log
import app.iris.firebase.AuthRepo
import app.iris.firebase.FirebaseInit
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.Source
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Optional sync of the household plan to the family: families/{familyId}/plan/household.
 *
 * Document: {members:[{name,phone,notes}], meetingPoints:[{kind,place,notes}], outOfArea:{name,phone,city},
 * inCity:{name,phone,city}, t (UTC ISO), updatedBy (uid), updatedAt (server timestamp)}.
 * Latest `t` wins, like the family board. Only family members can read or write it (needs the rules block
 * requested from the monorepo owner). The go-bag checklist stays on the phone.
 * Every call degrades to [SyncResult.Unavailable] when Firebase is missing or the user is signed out.
 */
class PlanSync(private val auth: AuthRepo) {

    sealed interface SyncResult {
        data object Pushed : SyncResult
        /** Saved in the local Firestore cache; it uploads when a connection appears. */
        data object Queued : SyncResult
        data class Pulled(val plan: HouseholdPlan) : SyncResult
        /** The family copy is the same age or older than this phone's plan. */
        data object LocalIsNewer : SyncResult
        /** The family copy is newer than this phone's plan: push refused, pull to see it. */
        data object RemoteIsNewer : SyncResult
        data object NothingRemote : SyncResult
        /** Not a member of that family, or the rules do not allow plan sync. */
        data object Denied : SyncResult
        data object Unavailable : SyncResult
        data class Failed(val message: String) : SyncResult
    }

    val available: Boolean get() = FirebaseInit.isAvailable

    private val db: FirebaseFirestore?
        get() = FirebaseInit.app?.let { runCatching { FirebaseFirestore.getInstance(it) }.getOrNull() }

    /** Uploads [plan] unless the family copy is newer. */
    suspend fun push(familyId: String, plan: HouseholdPlan): SyncResult {
        val id = familyId.trim().takeIf { it.isNotEmpty() } ?: return SyncResult.Failed("no family id")
        val db = db ?: return SyncResult.Unavailable
        val uid = auth.ensureSignedIn() ?: return SyncResult.Unavailable
        val t = plan.updatedAt ?: nowIso()
        return guarded {
            val ref = db.collection(FAMILIES).document(id).collection(PLAN).document(DOC)
            val remote = withTimeoutOrNull(READ_MS) { ref.get(Source.DEFAULT).await() }
            val remoteT = parseIso(remote?.takeIf { it.exists() }?.getString("t"))
            val localT = parseIso(t)
            if (remoteT != null && localT != null && remoteT.isAfter(localT)) return@guarded SyncResult.RemoteIsNewer

            val task = ref.set(toDoc(plan, t, uid))
            if (withTimeoutOrNull(WRITE_ACK_MS) { task.await() } != null) SyncResult.Pushed else SyncResult.Queued
        }
    }

    /** Downloads the family plan; returns [SyncResult.Pulled] only when it is newer than [local]. */
    suspend fun pull(familyId: String, local: HouseholdPlan): SyncResult {
        val id = familyId.trim().takeIf { it.isNotEmpty() } ?: return SyncResult.Failed("no family id")
        val db = db ?: return SyncResult.Unavailable
        auth.ensureSignedIn() ?: return SyncResult.Unavailable
        return guarded {
            val snap = withTimeoutOrNull(READ_MS) {
                db.collection(FAMILIES).document(id).collection(PLAN).document(DOC).get().await()
            } ?: return@guarded SyncResult.Failed("timeout")
            if (!snap.exists()) return@guarded SyncResult.NothingRemote
            val remote = fromDoc(snap) ?: return@guarded SyncResult.Failed("unreadable plan")
            val remoteT = parseIso(remote.updatedAt)
            val localT = parseIso(local.updatedAt)
            if (localT == null || local.isEmpty || (remoteT != null && remoteT.isAfter(localT))) SyncResult.Pulled(remote)
            else SyncResult.LocalIsNewer
        }
    }

    private fun toDoc(plan: HouseholdPlan, t: String, uid: String): Map<String, Any> = mapOf(
        "members" to plan.members.take(MAX_MEMBERS).map {
            mapOf("name" to it.name.take(60), "phone" to it.phone.take(30), "notes" to it.notes.take(200))
        },
        "meetingPoints" to plan.meetingPoints.map {
            mapOf("kind" to it.kind.name, "place" to it.place.take(200), "notes" to it.notes.take(200))
        },
        "outOfArea" to contactDoc(plan.outOfArea),
        "inCity" to contactDoc(plan.inCity),
        "t" to t,
        "updatedBy" to uid,
        "updatedAt" to FieldValue.serverTimestamp(),
    )

    private fun contactDoc(c: PlanContact) =
        mapOf("name" to c.name.take(60), "phone" to c.phone.take(30), "city" to c.city.take(60))

    private fun fromDoc(d: DocumentSnapshot): HouseholdPlan? = try {
        val members = (d.get("members") as? List<*>).orEmpty().mapNotNull { m ->
            val map = m as? Map<*, *> ?: return@mapNotNull null
            PlanMember(name = map.str("name"), phone = map.str("phone"), notes = map.str("notes"))
        }
        val remotePoints = (d.get("meetingPoints") as? List<*>).orEmpty().mapNotNull { m ->
            val map = m as? Map<*, *> ?: return@mapNotNull null
            val kind = MeetingKind.entries.firstOrNull { it.name == map["kind"] } ?: return@mapNotNull null
            MeetingPoint(kind = kind, place = map.str("place"), notes = map.str("notes"))
        }
        HouseholdPlan(
            members = members,
            meetingPoints = MeetingKind.entries.map { k -> remotePoints.firstOrNull { it.kind == k } ?: MeetingPoint(k) },
            outOfArea = contactFrom(d.get("outOfArea")),
            inCity = contactFrom(d.get("inCity")),
            updatedAt = d.getString("t"),
        )
    } catch (t: Throwable) {
        Log.w(TAG, "Plan document unreadable", t)
        null
    }

    private fun contactFrom(value: Any?): PlanContact {
        val map = value as? Map<*, *> ?: return PlanContact()
        return PlanContact(name = map.str("name"), phone = map.str("phone"), city = map.str("city"))
    }

    private fun Map<*, *>.str(key: String): String = (this[key] as? String).orEmpty()

    private suspend fun guarded(block: suspend () -> SyncResult): SyncResult = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (e: FirebaseFirestoreException) {
        Log.w(TAG, "Plan sync failed: ${e.code}")
        when (e.code) {
            FirebaseFirestoreException.Code.PERMISSION_DENIED -> SyncResult.Denied
            FirebaseFirestoreException.Code.UNAVAILABLE -> SyncResult.Unavailable
            else -> SyncResult.Failed(e.code.name)
        }
    } catch (t: Throwable) {
        Log.w(TAG, "Plan sync failed", t)
        SyncResult.Failed(t.message ?: t.javaClass.simpleName)
    }

    private companion object {
        const val TAG = "IrisPrepare"
        const val FAMILIES = "families"
        const val PLAN = "plan"
        const val DOC = "household"
        const val MAX_MEMBERS = 20
        const val READ_MS = 8_000L
        /** Offline writes never get a server ack; after this the write counts as queued locally. */
        const val WRITE_ACK_MS = 4_000L
    }
}
