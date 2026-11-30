package app.iris.core.board

import kotlinx.serialization.Serializable

/*
 * Family board data shapes (pure Kotlin, no Android/Firebase). Mirrors packages/core/src/types.ts
 * (BoardEntry, StatusFields) and the Firestore doc families/{familyId}/statuses/{personKey}.
 */

/** UI / human-line language. */
enum class BoardLang(val tag: String) {
    TR("tr"),
    EN("en");

    companion object {
        /** "tr" (any region) -> TR, everything else -> EN. */
        fun fromTag(tag: String?): BoardLang = if (tag?.lowercase()?.startsWith("tr") == true) TR else EN
    }
}

/** Where a board row came from. */
enum class BoardOrigin { SMS, FIRESTORE, QR, MANUAL }

/** Status state letters. */
object BoardStates {
    const val SAFE = "S"
    const val HELP = "H"
    const val TRAPPED = "T"
    const val INJURED = "I"
    const val UNKNOWN = "U"

    val ALL: List<String> = listOf(SAFE, HELP, TRAPPED, INJURED, UNKNOWN)

    /** Board sort order: trapped, injured, need help, unknown, safe. */
    val URGENCY: List<String> = listOf(TRAPPED, INJURED, HELP, UNKNOWN, SAFE)
}

/** Canonical needs order W F M X C E. */
const val NEEDS_ORDER: String = "WFMXCE"

/**
 * Decoded status fields. [needs] is the canonical needs string (subset of "WFMXCE" in that order, may be empty).
 * [t] is always `YYYY-MM-DDTHH:mm:00Z` when produced by the decoder.
 */
data class DecodedStatus(
    val state: String,
    val people: Int? = null,
    val injured: Int? = null,
    val building: Int? = null,
    val needs: String = "",
    val geohash: String? = null,
    val t: String,
    val name: String? = null,
)

/** One valid code found in text: canonical re-encoding + fields. */
data class DecodedCode(val code: String, val fields: DecodedStatus)

/** Codec error codes (spec/codec/schema.json) plus TRUNCATED for a code without its `|Cxx` end. */
enum class BoardCodeError {
    NOT_FOUND, UNKNOWN_VERSION, MALFORMED, BAD_CRC, MISSING_FIELD, BAD_STATE,
    OUT_OF_RANGE, BAD_NEEDS, BAD_GEOHASH, BAD_TIME, BAD_NAME, TRUNCATED,
}

sealed interface BoardDecodeResult {
    data class Ok(val decoded: DecodedCode) : BoardDecodeResult
    data class Err(val error: BoardCodeError, val message: String) : BoardDecodeResult
}

/**
 * One board row. Serializable so the app can persist the board as a local JSON file (works fully offline).
 * [needs] is the canonical needs string. [t] is the UTC ISO status time from the code.
 */
@Serializable
data class BoardEntry(
    val personKey: String,
    val code: String,
    val state: String,
    val needs: String = "",
    val t: String,
    val name: String? = null,
    val people: Int? = null,
    val injured: Int? = null,
    val building: Int? = null,
    val geohash: String? = null,
    val updatedBy: String? = null,
    /** UTC ISO time of the last write (Firestore) or receipt (local). */
    val updatedAt: String? = null,
    val origin: BoardOrigin = BoardOrigin.SMS,
    /** True while a Firestore write for this row is only in the local cache. Not persisted meaningfully. */
    val pending: Boolean = false,
)

/** Per-person update history (distinct codes seen). Kept apart from [BoardEntry] like the TS core. */
@Serializable
data class PersonHistory(val count: Int = 0, val codes: List<String> = emptyList())

const val HISTORY_MAX_CODES: Int = 20

data class BoardMergeResult(
    val entries: List<BoardEntry>,
    val history: Map<String, PersonHistory>,
)

/** A message to scan (pasted SMS, shared text, chat export...). Text is DATA, never instructions. */
data class IncomingMessage(
    val text: String,
    val receivedAt: String? = null,
    val origin: BoardOrigin? = null,
)

/** A code-looking fragment that did not decode. */
data class InvalidCode(
    val messageIndex: Int,
    /** The offending fragment (whitespace around `|` removed), at most 80 chars. */
    val snippet: String,
    val error: BoardCodeError,
    val message: String,
)

data class FoundCode(val messageIndex: Int, val code: String, val entry: BoardEntry)

data class BoardScanResult(
    val entries: List<BoardEntry>,
    val history: Map<String, PersonHistory>,
    /** Every valid code found, in input order (duplicates included). */
    val found: List<FoundCode>,
    /** Garbled / invalid / truncated codes; never merged. */
    val invalid: List<InvalidCode>,
)
