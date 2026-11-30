package app.iris.firebase

import org.junit.Assert.assertEquals
import org.junit.Test

class GuidesVersionCheckTest {
    @Test
    fun sameVersionIsCurrent() {
        assertEquals(GuidesVersionStatus.Current("2026.11.18"), GuidesVersionCheck.compare("2026.11.18", "2026.11.18"))
        assertEquals(GuidesVersionStatus.Current("2026.11.18"), GuidesVersionCheck.compare(" 2026.11.18", "2026.11.18 "))
    }

    @Test
    fun differentVersionDiffers() {
        assertEquals(
            GuidesVersionStatus.Differs("2026.11.18", "2026.12.01"),
            GuidesVersionCheck.compare("2026.11.18", "2026.12.01"),
        )
        // Any difference is reported (also an older announced version), never blocking.
        assertEquals(
            GuidesVersionStatus.Differs("2026.11.18", "2026.11.01"),
            GuidesVersionCheck.compare("2026.11.18", "2026.11.01"),
        )
    }

    @Test
    fun missingSidesAreUnknown() {
        assertEquals(GuidesVersionStatus.Unknown, GuidesVersionCheck.compare(null, "2026.11.18"))
        assertEquals(GuidesVersionStatus.Unknown, GuidesVersionCheck.compare("2026.11.18", ""))
        assertEquals(GuidesVersionStatus.Unknown, GuidesVersionCheck.compare("  ", null))
    }

    @Test
    fun compareAllPrefersAMismatch() {
        assertEquals(
            GuidesVersionStatus.Differs("2026.11.01", "2026.11.18"),
            GuidesVersionCheck.compareAll(listOf("2026.11.18", "2026.11.01"), "2026.11.18"),
        )
        assertEquals(
            GuidesVersionStatus.Current("2026.11.18"),
            GuidesVersionCheck.compareAll(listOf(null, "2026.11.18"), "2026.11.18"),
        )
        assertEquals(GuidesVersionStatus.Unknown, GuidesVersionCheck.compareAll(listOf(null, null), "2026.11.18"))
        assertEquals(GuidesVersionStatus.Unknown, GuidesVersionCheck.compareAll(emptyList(), "2026.11.18"))
    }
}
