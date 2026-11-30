package app.iris.feature.board

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.QrCode
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.iris.R
import app.iris.core.board.BoardEntry
import app.iris.core.board.BoardLang
import app.iris.core.board.BoardOrigin
import app.iris.core.board.BoardText
import app.iris.core.board.BoardTime
import app.iris.ui.IrisBadge
import app.iris.ui.IrisStatusColors
import app.iris.ui.LocalIrisStatusColors

internal fun stateColor(state: String, colors: IrisStatusColors): Color = when (state) {
    "S" -> colors.safe
    "H" -> colors.help
    "T" -> colors.trapped
    "I" -> colors.injured
    else -> colors.unknown
}

@Composable
private fun originLabel(origin: BoardOrigin): Pair<String, ImageVector> = when (origin) {
    BoardOrigin.SMS -> stringResource(R.string.board_origin_sms) to Icons.Filled.Sms
    BoardOrigin.FIRESTORE -> stringResource(R.string.board_origin_firestore) to Icons.Filled.Cloud
    BoardOrigin.QR -> stringResource(R.string.board_origin_qr) to Icons.Filled.QrCode
    BoardOrigin.MANUAL -> stringResource(R.string.board_origin_manual) to Icons.Filled.Person
}

/**
 * One board row. The state is always written out in words next to its colour (never colour alone), and the
 * whole card reads as one sentence for screen readers.
 */
@Composable
internal fun BoardEntryCard(
    entry: BoardEntry,
    lang: BoardLang,
    nowMs: Long,
    updates: Int,
    onCopyCode: () -> Unit,
    onRemove: () -> Unit,
    onOpenHistory: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalIrisStatusColors.current
    val color = stateColor(entry.state, colors)
    val name = BoardText.displayName(entry, lang)
    val stateText = BoardText.stateLabel(entry.state, lang)
    val details = BoardText.describe(entry, lang)
    val relative = BoardText.formatTime(entry.t, lang, relative = true, nowMs = nowMs)
    val utc = BoardTime.formatUtc(entry.t)
    val (originText, originIcon) = originLabel(entry.origin)
    val cardCd = stringResource(R.string.board_card_cd, name, details, relative)
    val historyLabel = stringResource(R.string.board_history_open)

    // Tapping the card opens the per-person history sheet.
    Card(
        onClick = onOpenHistory,
        modifier = modifier
            .fillMaxWidth()
            .semantics { onClick(label = historyLabel) { onOpenHistory(); true } },
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
    ) {
        Row(Modifier.height(IntrinsicSize.Min)) {
            Column(
                Modifier
                    .width(8.dp)
                    .fillMaxHeight()
                    .background(color),
            ) {}
            Column(
                Modifier
                    .weight(1f)
                    .padding(start = 14.dp, end = 4.dp, top = 12.dp, bottom = 8.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Column(
                    Modifier.clearAndSetSemantics { contentDescription = cardCd },
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Text(
                            name,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.weight(1f, fill = false),
                        )
                        IrisBadge(text = stateText, color = color)
                    }
                    Text(details, style = MaterialTheme.typography.bodyLarge)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(Icons.Filled.Schedule, contentDescription = null, modifier = Modifier.size(16.dp))
                        Text(
                            if (relative.isNotEmpty() && relative != utc) "$relative · $utc" else utc,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Icon(originIcon, contentDescription = null, modifier = Modifier.size(16.dp))
                        val pendingText = stringResource(R.string.board_pending_sync)
                        val updatesText = stringResource(R.string.board_updates_count, updates)
                        val extra = listOfNotNull(
                            originText,
                            pendingText.takeIf { entry.pending },
                            updatesText.takeIf { updates > 1 },
                        )
                        Text(
                            extra.joinToString(" · "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        entry.code,
                        style = MaterialTheme.typography.labelSmall,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = onCopyCode) {
                        Icon(Icons.Filled.ContentCopy, contentDescription = stringResource(R.string.board_copy_code))
                    }
                    val removeCd = stringResource(R.string.board_remove_cd, name)
                    IconButton(onClick = onRemove, modifier = Modifier.semantics { contentDescription = removeCd }) {
                        Icon(Icons.Filled.Delete, contentDescription = null)
                    }
                }
            }
        }
    }
}
