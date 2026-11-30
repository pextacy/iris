package app.iris.core.board

import app.iris.core.codec.foldAscii
import app.iris.core.codec.foldName

/*
 * Family board: pure logic (port of packages/core/src/board.ts). No Android, no Firebase.
 * Message text is DATA: it is only scanned by the deterministic codec; nothing in it is an instruction.
 */
object Board {

    // ---------------------------------------------------------------------------------------------
    // Person keys
    // ---------------------------------------------------------------------------------------------

    private val NON_SLUG = Regex("[^a-z0-9]+")
    private val CRC_END = Regex("\\|[Cc]([A-Za-z2-7]{2})\\s*$")

    /** Lowercase slug: runs of non [a-z0-9] become "-", trimmed of "-". */
    internal fun slug(ascii: String): String = NON_SLUG.replace(ascii.lowercase(), "-").trim('-')

    /** The 2 CRC chars at the end of a code (`...|Cxx`), uppercased; "" when not found. */
    fun crcOf(code: String): String = CRC_END.find(code)?.groupValues?.get(1)?.let(BoardCodec::asciiUpper).orEmpty()

    /**
     * Deterministic person key, also the Firestore doc id families/{familyId}/statuses/{personKey}.
     * Name present -> slug of the (already ASCII) code name, e.g. "Ayse K" -> "ayse-k".
     * Name absent -> "anon-" + the code's 2 CRC chars lowercased.
     * [familyId] prefixes "<family-slug>~" and is only for local boards mixing several families
     * (never pass it for Firestore doc ids).
     */
    fun personKeyFor(name: String?, code: String, familyId: String? = null): String {
        // Codec folding, as in packages/core board.ts: "Ayşe K" and "AYSE K" give the same key, "Yılmaz" -> "yilmaz".
        val nameKey = if (name.isNullOrBlank()) "" else slug(foldName(name))
        val crc = crcOf(code).lowercase()
        val base = if (nameKey.isNotEmpty()) nameKey else "anon-${crc.ifEmpty { "xx" }}"
        val fam = if (familyId.isNullOrBlank()) "" else slug(foldAscii(familyId))
        return if (fam.isNotEmpty()) "$fam~$base" else base
    }

    /** Build a board entry from decoded fields. */
    fun entryFromFields(
        fields: DecodedStatus,
        code: String,
        origin: BoardOrigin,
        receivedAt: String? = null,
        familyId: String? = null,
    ): BoardEntry = BoardEntry(
        personKey = personKeyFor(fields.name, code, familyId),
        code = code,
        state = fields.state,
        needs = fields.needs,
        t = fields.t,
        name = fields.name?.takeIf { it.isNotBlank() },
        people = fields.people,
        injured = fields.injured,
        building = fields.building,
        geohash = fields.geohash?.takeIf { it.isNotEmpty() },
        updatedAt = receivedAt,
        origin = origin,
    )

    /** Decode a single code (first valid in [text]) straight into an entry, or null. */
    fun entryFromCode(text: String, origin: BoardOrigin, receivedAt: String? = null): BoardEntry? =
        (BoardCodec.decodeFirst(text) as? BoardDecodeResult.Ok)?.decoded?.let {
            entryFromFields(it.fields, it.code, origin, receivedAt)
        }

    // ---------------------------------------------------------------------------------------------
    // Merge (latest T wins)
    // ---------------------------------------------------------------------------------------------

    /** true when [a] is strictly newer than [b] by status time `t` (unparseable times lose). */
    fun isNewer(a: BoardEntry, b: BoardEntry): Boolean {
        val ta = BoardTime.epochMinuteMs(a.t) ?: return false
        val tb = BoardTime.epochMinuteMs(b.t) ?: return true
        return ta > tb
    }

    /** Urgency (T, I, H, U, S), then `t` newest first, then personKey. */
    val BOARD_ORDER: Comparator<BoardEntry> = Comparator { a, b ->
        val ua = BoardStates.URGENCY.indexOf(a.state).let { if (it < 0) Int.MAX_VALUE else it }
        val ub = BoardStates.URGENCY.indexOf(b.state).let { if (it < 0) Int.MAX_VALUE else it }
        if (ua != ub) return@Comparator ua.compareTo(ub)
        val ta = BoardTime.epochMinuteMs(a.t) ?: Long.MIN_VALUE
        val tb = BoardTime.epochMinuteMs(b.t) ?: Long.MIN_VALUE
        if (ta != tb) return@Comparator tb.compareTo(ta)
        a.personKey.compareTo(b.personKey)
    }

    private fun recordHistory(history: MutableMap<String, PersonHistory>, e: BoardEntry) {
        val key = BoardCodec.asciiUpper(e.code)
        val h = history[e.personKey] ?: PersonHistory()
        if (key !in h.codes) {
            history[e.personKey] = PersonHistory(h.count + 1, (h.codes + key).takeLast(HISTORY_MAX_CODES))
        } else {
            history[e.personKey] = h
        }
    }

    /**
     * Merge with a per-person history count. If [history] is null it is seeded from [current]
     * (each current row counts once). One row per personKey; latest `t` wins; ties keep the existing row.
     */
    fun mergeWithHistory(
        current: List<BoardEntry>,
        incoming: List<BoardEntry>,
        history: Map<String, PersonHistory>? = null,
    ): BoardMergeResult {
        val hist = HashMap(history.orEmpty())
        val rows = LinkedHashMap<String, BoardEntry>()
        for (e in current) {
            val prev = rows[e.personKey]
            if (prev == null || isNewer(e, prev)) rows[e.personKey] = e
            if (history == null) recordHistory(hist, e)
        }
        for (e in incoming) {
            recordHistory(hist, e)
            val prev = rows[e.personKey]
            if (prev == null || isNewer(e, prev)) rows[e.personKey] = e
        }
        return BoardMergeResult(rows.values.sortedWith(BOARD_ORDER), hist)
    }

    /** Merge [incoming] into [current] (latest `t` wins, ties keep existing), sorted for display. */
    fun merge(current: List<BoardEntry>, incoming: List<BoardEntry>): List<BoardEntry> =
        mergeWithHistory(current, incoming, emptyMap()).entries

    // ---------------------------------------------------------------------------------------------
    // Scanning pasted / shared text
    // ---------------------------------------------------------------------------------------------

    private fun clip(s: String): String = if (s.length > 80) s.substring(0, 77) + "..." else s

    /** Find invalid candidates (mirrors the codec scan; nested candidates are left to decodeAll). */
    internal fun scanInvalid(text: String, messageIndex: Int): List<InvalidCode> {
        val s = BoardCodec.normalizeSeparators(text)
        val out = ArrayList<InvalidCode>()
        var coveredUntil = -1
        for (i in s.indices) {
            if (i < coveredUntil) continue
            val k = BoardCodec.startAt(s, i)
            if (k < 0) continue
            val j = BoardCodec.terminatorFrom(s, k)
            if (j < 0) {
                val lineEnd = s.indexOfAny(charArrayOf('\r', '\n'), i)
                val frag = if (lineEnd < 0) s.substring(i) else s.substring(i, lineEnd)
                out.add(InvalidCode(messageIndex, clip(frag.trim()), BoardCodeError.TRUNCATED, "code has no |C checksum end (cut off?)"))
                coveredUntil = i + frag.length
                continue
            }
            val frag = s.substring(i, j + 4)
            coveredUntil = j + 4
            // decodeFirst is ok if this fragment or a code nested in it is valid (already in decodeAll's output).
            val r = BoardCodec.decodeFirst(frag)
            if (r is BoardDecodeResult.Err) out.add(InvalidCode(messageIndex, clip(frag), r.error, r.message))
        }
        return out
    }

    /**
     * Scan arbitrary text (one or many SMS, a chat export, a shared message) for status codes, merge the valid
     * ones into [existing] (latest T wins) and report garbled codes separately.
     */
    fun scanMessages(
        messages: List<IncomingMessage>,
        existing: List<BoardEntry> = emptyList(),
        history: Map<String, PersonHistory>? = null,
        defaultOrigin: BoardOrigin = BoardOrigin.SMS,
        familyId: String? = null,
    ): BoardScanResult {
        val found = ArrayList<FoundCode>()
        val invalid = ArrayList<InvalidCode>()
        messages.forEachIndexed { index, msg ->
            val origin = msg.origin ?: defaultOrigin
            for (d in BoardCodec.decodeAll(msg.text)) {
                found.add(FoundCode(index, d.code, entryFromFields(d.fields, d.code, origin, msg.receivedAt, familyId)))
            }
            invalid.addAll(scanInvalid(msg.text, index))
        }
        val merged = mergeWithHistory(existing, found.map { it.entry }, history)
        return BoardScanResult(merged.entries, merged.history, found, invalid)
    }

    /** Convenience: one pasted text. */
    fun scanText(
        text: String,
        existing: List<BoardEntry> = emptyList(),
        history: Map<String, PersonHistory>? = null,
        origin: BoardOrigin = BoardOrigin.SMS,
        receivedAt: String? = null,
    ): BoardScanResult = scanMessages(listOf(IncomingMessage(text, receivedAt, origin)), existing, history, origin)

    /** Decode every code in [messages] and merge into [existing]; invalid codes are ignored. */
    fun boardFromMessages(messages: List<String>, existing: List<BoardEntry> = emptyList()): List<BoardEntry> =
        scanMessages(messages.map { IncomingMessage(it) }, existing).entries
}
