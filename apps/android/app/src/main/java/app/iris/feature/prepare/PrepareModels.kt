package app.iris.feature.prepare

import kotlinx.serialization.Serializable
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/**
 * Household emergency plan, stored on the phone (see [PrepareStore]) and optionally synced to the family
 * (see [PlanSync]). Every field is free text typed by the user; Iris never fills it in.
 */
@Serializable
data class HouseholdPlan(
    val members: List<PlanMember> = emptyList(),
    val meetingPoints: List<MeetingPoint> = MeetingKind.entries.map { MeetingPoint(kind = it) },
    /** Out-of-area contact (bölge dışı bağlantı kişisi): everyone reports to this person by SMS. */
    val outOfArea: PlanContact = PlanContact(),
    /** In-city support person (şehir içi destek kişisi). */
    val inCity: PlanContact = PlanContact(),
    /** UTC ISO `YYYY-MM-DDTHH:MM:SSZ` of the last plan edit (latest wins when syncing). */
    val updatedAt: String? = null,
) {
    fun meeting(kind: MeetingKind): MeetingPoint =
        meetingPoints.firstOrNull { it.kind == kind } ?: MeetingPoint(kind = kind)

    val isEmpty: Boolean
        get() = members.isEmpty() && meetingPoints.all { it.isEmpty } && outOfArea.isEmpty && inCity.isEmpty
}

@Serializable
data class PlanMember(
    val id: String = newId(),
    val name: String = "",
    val phone: String = "",
    /** Needs the household should remember (medication, mobility aid, pet...). Typed by the user. */
    val notes: String = "",
)

@Serializable
enum class MeetingKind { NEAR_HOME, OUTSIDE_AREA, ASSEMBLY_AREA }

@Serializable
data class MeetingPoint(
    val kind: MeetingKind,
    val place: String = "",
    val notes: String = "",
) {
    val isEmpty: Boolean get() = place.isBlank() && notes.isBlank()
}

@Serializable
data class PlanContact(
    val name: String = "",
    val phone: String = "",
    val city: String = "",
) {
    val isEmpty: Boolean get() = name.isBlank() && phone.isBlank() && city.isBlank()
}

/** An item the user added to the go-bag themselves (shown as "added by you", never as guide content). */
@Serializable
data class CustomItem(
    val id: String = newId(),
    val text: String,
)

/** Everything Prepare stores locally. */
@Serializable
data class PrepareState(
    val plan: HouseholdPlan = HouseholdPlan(),
    /** Packed go-bag item ids (guide items: `<passageId>:<hash>`, custom items: their id). */
    val packed: Set<String> = emptySet(),
    val customItems: List<CustomItem> = emptyList(),
    /** Optional family id used for plan sync (the family invite id from the Family tab). */
    val familyId: String = "",
    /** UTC ISO time of the last successful push or pull. */
    val lastSyncedAt: String? = null,
)

internal fun newId(): String = UUID.randomUUID().toString()

/** Now as UTC ISO with seconds precision, the format the Firestore rules expect for `t`. */
internal fun nowIso(): String = Instant.now().truncatedTo(ChronoUnit.SECONDS).toString()

/** Parses an ISO instant, or null. */
internal fun parseIso(value: String?): Instant? =
    value?.let { runCatching { Instant.parse(it) }.getOrNull() }
