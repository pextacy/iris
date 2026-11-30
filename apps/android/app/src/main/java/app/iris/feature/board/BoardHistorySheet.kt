package app.iris.feature.board

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Place
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.iris.R
import app.iris.core.board.BoardEntry
import app.iris.core.board.BoardLang
import app.iris.core.board.BoardText
import app.iris.core.board.BoardTime
import app.iris.core.board.HISTORY_MAX_CODES
import app.iris.core.board.PersonHistory
import app.iris.ui.IrisBadge
import app.iris.ui.LocalIrisStatusColors

/** Bottom sheet with one person's stored statuses, newest first (the "last seen" trail). */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun BoardHistorySheet(
    entry: BoardEntry,
    history: PersonHistory?,
    lang: BoardLang,
    nowMs: Long,
    onDismiss: () -> Unit,
) {
    val items = remember(entry, history) { BoardHistory.items(entry, history) }
    val name = BoardText.displayName(entry, lang)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = false)) {
        LazyColumn(
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            item {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        stringResource(R.string.board_history_title, name),
                        style = MaterialTheme.typography.titleLarge,
                        modifier = Modifier.semantics { heading() },
                    )
                    Text(
                        stringResource(R.string.board_history_intro, HISTORY_MAX_CODES),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            items(items, key = { it.code }) { item -> HistoryRow(item, lang, nowMs) }
        }
    }
}

@Composable
private fun HistoryRow(item: HistoryItem, lang: BoardLang, nowMs: Long) {
    val e = item.entry
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(
            containerColor = if (item.isCurrent) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainer,
        ),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (e == null) {
                Text(stringResource(R.string.board_history_undecodable), style = MaterialTheme.typography.bodyMedium)
            } else {
                val color = stateColor(e.state, LocalIrisStatusColors.current)
                val stateText = BoardText.stateLabel(e.state, lang)
                val details = BoardText.describe(e, lang, includeLocation = false)
                val relative = BoardText.formatTime(e.t, lang, relative = true, nowMs = nowMs)
                val utc = BoardTime.formatUtc(e.t)
                val time = if (relative.isNotEmpty() && relative != utc) "$relative · $utc" else utc
                val place = e.geohash?.let { stringResource(R.string.board_history_place, it) }
                    ?: stringResource(R.string.board_history_no_place)
                val current = stringResource(R.string.board_history_current).takeIf { item.isCurrent }
                val cd = listOfNotNull(current, details, time, place).joinToString(". ")
                Column(
                    Modifier.clearAndSetSemantics { contentDescription = cd },
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        IrisBadge(text = stateText, color = color)
                        if (current != null) {
                            Text(current, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSecondaryContainer)
                        }
                    }
                    Text(details, style = MaterialTheme.typography.bodyLarge)
                    MetaLine(Icons.Filled.Schedule, time)
                    MetaLine(Icons.Filled.Place, place)
                }
            }
            Text(
                item.code,
                style = MaterialTheme.typography.labelSmall,
                fontFamily = FontFamily.Monospace,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun MetaLine(icon: androidx.compose.ui.graphics.vector.ImageVector, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Icon(icon, contentDescription = null, modifier = Modifier.size(16.dp))
        Text(text, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
