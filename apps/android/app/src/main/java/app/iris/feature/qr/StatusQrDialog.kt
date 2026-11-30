package app.iris.feature.qr

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import app.iris.R
import app.iris.feature.board.BoardLinks

/** The QR payload for a status code: an iris://board?code= link the other phone opens with Iris. */
fun statusQrPayload(code: String): String = BoardLinks.boardCodeLink(code)

/**
 * Shows [code] as a QR of `iris://board?code=<code>`, so another phone can scan it with no connection.
 * [summary] is the human line (name: state...) shown above the image and used for the screen-reader label.
 */
@Composable
fun StatusQrDialog(code: String, summary: String, onDismiss: () -> Unit) {
    val qr = remember(code) { QrEncoder.encode(statusQrPayload(code)) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.board_qr_title)) },
        text = {
            Column(
                Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(summary, style = MaterialTheme.typography.bodyLarge)
                if (qr != null) {
                    QrImage(
                        qr,
                        contentDescription = stringResource(R.string.board_qr_cd, summary),
                        modifier = Modifier
                            .fillMaxWidth()
                            .widthIn(max = 320.dp),
                    )
                    Text(
                        stringResource(R.string.board_qr_hint),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                } else {
                    Text(stringResource(R.string.board_qr_too_long), style = MaterialTheme.typography.bodyMedium)
                }
                Text(code, style = MaterialTheme.typography.labelMedium, fontFamily = FontFamily.Monospace)
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.board_close)) } },
    )
}
