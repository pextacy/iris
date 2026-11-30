package app.iris.firebase

/** Result of comparing the guide pack stored on the phone with Remote Config `guides_version`. */
sealed interface GuidesVersionStatus {
    /** Bundled pack or remote version unknown (pack not loaded, key blank). No notice. */
    data object Unknown : GuidesVersionStatus

    /** The phone has the announced pack. */
    data class Current(val version: String) : GuidesVersionStatus

    /**
     * The announced version differs from the pack on this phone. Non-blocking: answers keep quoting the bundled
     * pack (with its own source and date); the notice only tells the user a newer/other pack exists.
     */
    data class Differs(val bundled: String, val latest: String) : GuidesVersionStatus
}

object GuidesVersionCheck {
    /** Compares versions after trimming; blank or missing sides give [GuidesVersionStatus.Unknown]. */
    fun compare(bundled: String?, remote: String?): GuidesVersionStatus {
        val b = bundled?.trim().orEmpty()
        val r = remote?.trim().orEmpty()
        if (b.isEmpty() || r.isEmpty()) return GuidesVersionStatus.Unknown
        return if (b == r) GuidesVersionStatus.Current(b) else GuidesVersionStatus.Differs(b, r)
    }

    /**
     * One status for several bundled packs (e.g. tr and en): the first pack that differs, else Current when all
     * known packs match, else Unknown.
     */
    fun compareAll(bundled: Collection<String?>, remote: String?): GuidesVersionStatus {
        val results = bundled.map { compare(it, remote) }
        return results.firstOrNull { it is GuidesVersionStatus.Differs }
            ?: results.firstOrNull { it is GuidesVersionStatus.Current }
            ?: GuidesVersionStatus.Unknown
    }
}
