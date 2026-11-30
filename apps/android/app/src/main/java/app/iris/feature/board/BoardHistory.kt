package app.iris.feature.board

import app.iris.core.board.Board
import app.iris.core.board.BoardCodec
import app.iris.core.board.BoardEntry
import app.iris.core.board.BoardTime
import app.iris.core.board.PersonHistory

/** One stored status of a person, decoded with the core codec. [entry] is null if the stored code no longer decodes. */
data class HistoryItem(val code: String, val entry: BoardEntry?, val isCurrent: Boolean)

/**
 * The per-person "last seen" trail: every distinct code kept in [PersonHistory.codes] (up to 20), decoded and
 * listed newest first by status time. Codes with the same time keep arrival order reversed (latest received
 * first). Undecodable codes go last.
 */
object BoardHistory {
    fun items(current: BoardEntry, history: PersonHistory?): List<HistoryItem> {
        val codes = history?.codes.orEmpty().ifEmpty { listOf(current.code) }
        val currentKey = BoardCodec.asciiUpper(current.code)
        val seen = HashSet<String>()
        val decoded = codes.mapIndexedNotNull { index, code ->
            val key = BoardCodec.asciiUpper(code)
            if (!seen.add(key)) return@mapIndexedNotNull null
            val entry = Board.entryFromCode(code, current.origin)
            Triple(index, entry, HistoryItem(code, entry, key == currentKey))
        }
        return decoded.sortedWith(
            compareByDescending<Triple<Int, BoardEntry?, HistoryItem>> { (_, e, _) -> e?.let { BoardTime.epochMinuteMs(it.t) } ?: Long.MIN_VALUE }
                .thenByDescending { it.first },
        ).map { it.third }
    }
}
