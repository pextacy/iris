package app.iris.feature.composer

import androidx.annotation.StringRes
import app.iris.R
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** Status state letters (spec/codec/schema.json). */
enum class StatusLetter(val letter: String, @StringRes val label: Int, @StringRes val hint: Int) {
    S("S", R.string.composer_state_s, R.string.composer_state_s_hint),
    H("H", R.string.composer_state_h, R.string.composer_state_h_hint),
    T("T", R.string.composer_state_t, R.string.composer_state_t_hint),
    I("I", R.string.composer_state_i, R.string.composer_state_i_hint),
    U("U", R.string.composer_state_u, R.string.composer_state_u_hint),
    ;

    companion object {
        fun from(s: String?): StatusLetter? = entries.firstOrNull { it.letter.equals(s?.trim(), ignoreCase = true) }
    }
}

/** Need letters, in canonical codec order W F M X C E. */
enum class NeedLetter(val letter: String, @StringRes val label: Int) {
    W("W", R.string.composer_need_w),
    F("F", R.string.composer_need_f),
    M("M", R.string.composer_need_m),
    X("X", R.string.composer_need_x),
    C("C", R.string.composer_need_c),
    E("E", R.string.composer_need_e),
    ;

    companion object {
        fun from(s: String?): NeedLetter? = entries.firstOrNull { it.letter.equals(s?.trim(), ignoreCase = true) }
    }
}

/** Building values 0-3 (null = not stated). */
enum class BuildingValue(val value: Int, @StringRes val label: Int) {
    OK(0, R.string.composer_building_0),
    DAMAGED(1, R.string.composer_building_1),
    COLLAPSED(2, R.string.composer_building_2),
    OUTSIDE(3, R.string.composer_building_3),
}

/** Editable review form. Values are untrusted until [CoreBridge.validateAndEncode] accepts them. */
data class StatusForm(
    val state: StatusLetter = StatusLetter.U,
    val people: Int? = null,
    val injured: Int? = null,
    val building: Int? = null,
    val needs: Set<NeedLetter> = emptySet(),
    val name: String = "",
)

/** Where the form values came from. */
enum class FormOrigin { MANUAL, ON_DEVICE, CLOUD, AI_UNKNOWN }

/** A location the user explicitly added. Only the geohash goes into the code. */
data class AddedLocation(val geohash: String, val accuracyMeters: Float?)

internal object IsoTime {
    private val FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm':00Z'").withZone(ZoneOffset.UTC)

    /** Current UTC minute as `YYYY-MM-DDTHH:mm:00Z` (the codec's time resolution). */
    fun nowMinute(): String = FMT.format(Instant.now().truncatedTo(ChronoUnit.MINUTES))
}
