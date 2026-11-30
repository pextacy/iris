package app.iris.feature.board

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.Groups
import androidx.compose.material.icons.filled.QrCode
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.iris.LocalAppContainer
import app.iris.R
import app.iris.core.board.Board
import app.iris.core.board.BoardCodec
import app.iris.core.board.BoardDecodeResult
import app.iris.core.board.BoardLang
import app.iris.core.board.BoardOrigin
import app.iris.core.board.BoardScanResult
import app.iris.core.board.BoardText
import app.iris.core.board.InvalidCode
import app.iris.feature.qr.StatusQrDialog
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Inline result message (one at a time, announced politely to screen readers). */
private data class BoardMessage(val text: String, val warning: Boolean = false)

/**
 * Family board: paste or share messages with Iris codes, see one row per person (latest time wins), publish
 * your own status, and optionally sync with a family group through Firestore (offline persistence).
 * Everything except creating/joining a group works with no network.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun BoardScreen(modifier: Modifier = Modifier) {
    val container = LocalAppContainer.current
    val context = LocalContext.current
    val repo = remember(container) { BoardRepository.get(container) }
    val snapshot by repo.state.collectAsStateWithLifecycle()
    val busy by repo.busy.collectAsStateWithLifecycle()
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    val sharedText by container.sharedText.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()

    val lang = BoardLang.fromTag(LocalConfiguration.current.locales.get(0)?.language)

    var pasteText by rememberSaveable { mutableStateOf("") }
    var myCodeText by rememberSaveable { mutableStateOf("") }
    var familyName by rememberSaveable { mutableStateOf("") }
    var joinCode by rememberSaveable { mutableStateOf("") }
    var message by remember { mutableStateOf<BoardMessage?>(null) }
    var invalid by remember { mutableStateOf<List<InvalidCode>>(emptyList()) }
    var confirmLeave by remember { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }
    var nowMs by remember { mutableLongStateOf(System.currentTimeMillis()) }
    // Origin recorded for the pasted text: QR when it was prefilled from an iris://board?code= link.
    var pasteOrigin by rememberSaveable { mutableStateOf(BoardOrigin.SMS) }
    var historyFor by rememberSaveable { mutableStateOf<String?>(null) }
    var showQr by rememberSaveable { mutableStateOf(false) }

    // Strings used from coroutines.
    val sNone = stringResource(R.string.board_paste_none)
    val sFound = stringResource(R.string.board_paste_found)
    val sShared = stringResource(R.string.board_paste_shared_received)
    val sCopied = stringResource(R.string.board_copied)
    val sLocal = stringResource(R.string.board_publish_local)
    val sSynced = stringResource(R.string.board_publish_synced)
    val sQueued = stringResource(R.string.board_publish_queued)
    val sKept = stringResource(R.string.board_publish_kept_newer)
    val sCloudNo = stringResource(R.string.board_publish_cloud_unavailable)
    val sFailed = stringResource(R.string.board_publish_failed)
    val sInvalid = stringResource(R.string.board_publish_invalid)
    val sCreated = stringResource(R.string.board_family_created)
    val sJoined = stringResource(R.string.board_family_join_ok)
    val sBadId = stringResource(R.string.board_family_bad_id)
    val sFamFailed = stringResource(R.string.board_family_failed)
    val sNeedsConn = stringResource(R.string.board_family_needs_connection)
    val sLeft = stringResource(R.string.board_family_left)
    val sLeftOffline = stringResource(R.string.board_family_left_offline)
    val sInviteIntro = stringResource(R.string.board_family_invite_intro)
    val sShareTitle = stringResource(R.string.board_family_share)
    val sLinkPrefilled = stringResource(R.string.board_link_prefilled)
    val sFamilyPrefilled = stringResource(R.string.board_link_family_prefilled)
    val sFamilyAlready = stringResource(R.string.board_link_family_already)

    fun reportScan(r: BoardScanResult, prefix: String? = null) {
        invalid = r.invalid
        val text = if (r.found.isEmpty()) sNone else sFound.format(r.found.size, r.found.map { it.entry.personKey }.distinct().size)
        message = BoardMessage(listOfNotNull(prefix, text).joinToString(" "), warning = r.found.isEmpty())
    }

    // Relative times ("5 min ago") refresh once a minute.
    LaunchedEffect(Unit) {
        while (true) {
            delay(60_000)
            nowMs = System.currentTimeMillis()
        }
    }

    // Text shared into Iris (ACTION_SEND text/plain from the SMS app) is read automatically.
    LaunchedEffect(sharedText) {
        if (sharedText == null) return@LaunchedEffect
        val text = container.consumeSharedText() ?: return@LaunchedEffect
        // iris:// links (QR scans, invite links) are only prefilled: the user checks and confirms.
        when (val link = BoardLinks.take(text)) {
            is IrisLink.StatusText -> {
                pasteText = link.text
                pasteOrigin = if (link.fromQr) BoardOrigin.QR else BoardOrigin.SMS
                invalid = emptyList()
                message = BoardMessage(sLinkPrefilled)
            }
            is IrisLink.Family -> {
                joinCode = link.familyId
                message = if (snapshot.familyId != null) BoardMessage(sFamilyAlready, warning = true) else BoardMessage(sFamilyPrefilled)
            }
            // A shared family invite text prefills the join field like an iris://family link.
            null -> {
                val invite = BoardRepository.inviteIdIn(text)
                if (invite != null) {
                    joinCode = invite
                    message = if (snapshot.familyId != null) BoardMessage(sFamilyAlready, warning = true) else BoardMessage(sFamilyPrefilled)
                    return@LaunchedEffect
                }
                pasteText = text
                pasteOrigin = BoardOrigin.SMS
                reportScan(repo.pasteText(text, BoardOrigin.SMS), sShared)
            }
        }
    }

    LaunchedEffect(snapshot.myCode) {
        if (myCodeText.isBlank()) snapshot.myCode?.let { myCodeText = it }
    }

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(stringResource(R.string.board_title), style = MaterialTheme.typography.headlineSmall)
                Text(
                    stringResource(R.string.board_subtitle),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        message?.let { m ->
            item(key = "message") { MessageRow(m) }
        }

        // ---- Paste / shared messages ------------------------------------------------------------
        item(key = "paste") {
            SectionCard(title = stringResource(R.string.board_paste_title)) {
                OutlinedTextField(
                    value = pasteText,
                    onValueChange = { pasteText = it },
                    label = { Text(stringResource(R.string.board_paste_label)) },
                    placeholder = { Text(stringResource(R.string.board_paste_hint)) },
                    minLines = 3,
                    maxLines = 8,
                    modifier = Modifier.fillMaxWidth(),
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = {
                        readClipboard(context)?.let { pasteText = it; pasteOrigin = BoardOrigin.SMS }
                    }) {
                        Icon(Icons.Filled.ContentPaste, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.board_paste_from_clipboard))
                    }
                    Button(
                        onClick = { scope.launch { reportScan(repo.pasteText(pasteText, pasteOrigin)) } },
                        enabled = pasteText.isNotBlank(),
                    ) { Text(stringResource(R.string.board_paste_read)) }
                }
                if (invalid.isNotEmpty()) {
                    Text(stringResource(R.string.board_paste_invalid_title), style = MaterialTheme.typography.labelLarge)
                    invalid.forEach { inv ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Icons.Filled.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                            Column {
                                Text(BoardText.describeInvalid(inv.error, lang), style = MaterialTheme.typography.bodyMedium)
                                Text(
                                    inv.snippet,
                                    style = MaterialTheme.typography.labelSmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
                Text(
                    stringResource(R.string.board_paste_share_tip),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        // ---- My status ----------------------------------------------------------------------------
        item(key = "mine") {
            SectionCard(title = stringResource(R.string.board_my_title)) {
                val mineEntry = snapshot.myCode?.let { code ->
                    snapshot.entries.firstOrNull { BoardCodec.asciiUpper(it.code) == BoardCodec.asciiUpper(code) }
                }
                if (mineEntry != null) {
                    Text(BoardText.line(mineEntry, lang, BoardText.TimeMode.RELATIVE, nowMs), style = MaterialTheme.typography.bodyLarge)
                } else {
                    Text(
                        stringResource(R.string.board_my_empty),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                OutlinedTextField(
                    value = myCodeText,
                    onValueChange = { myCodeText = it },
                    label = { Text(stringResource(R.string.board_my_label)) },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters, autoCorrectEnabled = false),
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = {
                        scope.launch {
                            val out = repo.publishOwn(myCodeText)
                            message = when (out) {
                                PublishOutcome.LocalOnly -> BoardMessage(sLocal)
                                PublishOutcome.Synced -> BoardMessage(sSynced)
                                PublishOutcome.Queued -> BoardMessage(sQueued)
                                PublishOutcome.KeptNewer -> BoardMessage(sKept)
                                PublishOutcome.CloudUnavailable -> BoardMessage(sCloudNo, warning = true)
                                is PublishOutcome.Failed -> BoardMessage(sFailed.format(out.message), warning = true)
                                is PublishOutcome.Invalid -> BoardMessage(sInvalid.format(BoardText.describeInvalid(out.error, lang)), warning = true)
                            }
                            if (out !is PublishOutcome.Invalid) {
                                (BoardCodec.decodeFirst(myCodeText) as? BoardDecodeResult.Ok)?.let { myCodeText = it.decoded.code }
                            }
                        }
                    },
                    enabled = myCodeText.isNotBlank(),
                ) {
                    Text(
                        stringResource(
                            if (snapshot.familyId != null) R.string.board_my_publish_family else R.string.board_my_publish,
                        ),
                    )
                }
                if (snapshot.myCode != null) {
                    OutlinedButton(onClick = { showQr = true }) {
                        Icon(Icons.Filled.QrCode, contentDescription = null)
                        Spacer(Modifier.width(8.dp))
                        Text(stringResource(R.string.board_my_show_qr))
                    }
                }
            }
        }

        // ---- Family group -------------------------------------------------------------------------
        item(key = "family") {
            SectionCard(title = stringResource(R.string.board_family_title), icon = { Icon(Icons.Filled.Groups, null) }) {
                val familyId = snapshot.familyId
                when {
                    familyId != null -> {
                        Text(
                            stringResource(R.string.board_family_joined, snapshot.familyName ?: stringResource(R.string.board_family_unnamed)),
                            style = MaterialTheme.typography.bodyLarge,
                        )
                        Text(
                            stringResource(R.string.board_family_code, familyId),
                            style = MaterialTheme.typography.bodyMedium,
                            fontFamily = FontFamily.Monospace,
                        )
                        Text(
                            stringResource(R.string.board_family_code_secret),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilledTonalButton(onClick = {
                                shareText(context, BoardRepository.inviteText(familyId, sInviteIntro), sShareTitle)
                            }) {
                                Icon(Icons.Filled.Share, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text(sShareTitle)
                            }
                            OutlinedButton(onClick = { copyToClipboard(context, familyId); message = BoardMessage(sCopied) }) {
                                Text(stringResource(R.string.board_copy_code))
                            }
                            TextButton(onClick = { confirmLeave = true }, enabled = !busy) {
                                Text(stringResource(R.string.board_family_leave))
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                stringResource(R.string.board_family_share_received),
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.weight(1f),
                            )
                            Switch(
                                checked = snapshot.shareReceived,
                                onCheckedChange = { on -> scope.launch { repo.setShareReceived(on) } },
                            )
                        }
                    }
                    !container.firebaseAvailable -> {
                        Text(stringResource(R.string.board_family_cloud_unavailable), style = MaterialTheme.typography.bodyMedium)
                    }
                    else -> {
                        Text(stringResource(R.string.board_family_none), style = MaterialTheme.typography.bodyMedium)
                        if (!online) {
                            Text(
                                stringResource(R.string.board_family_offline_note),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        OutlinedTextField(
                            value = familyName,
                            onValueChange = { familyName = it.take(60) },
                            label = { Text(stringResource(R.string.board_family_name_label)) },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Button(
                            onClick = {
                                scope.launch {
                                    message = when (repo.createFamily(familyName)) {
                                        is FamilyOutcome.Ok -> BoardMessage(sCreated)
                                        FamilyOutcome.CloudUnavailable -> BoardMessage(sNeedsConn, warning = true)
                                        FamilyOutcome.BadId, FamilyOutcome.Failed -> BoardMessage(sFamFailed, warning = true)
                                    }
                                }
                            },
                            enabled = !busy,
                        ) { Text(stringResource(R.string.board_family_create)) }
                        OutlinedTextField(
                            value = joinCode,
                            onValueChange = { joinCode = it },
                            label = { Text(stringResource(R.string.board_family_join_label)) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { readClipboard(context)?.let { joinCode = it.trim() } }) {
                                Icon(Icons.Filled.ContentPaste, contentDescription = stringResource(R.string.board_paste_from_clipboard))
                            }
                            Button(
                                onClick = {
                                    scope.launch {
                                        message = when (repo.joinFamily(joinCode)) {
                                            is FamilyOutcome.Ok -> BoardMessage(sJoined).also { joinCode = "" }
                                            FamilyOutcome.BadId -> BoardMessage(sBadId, warning = true)
                                            FamilyOutcome.CloudUnavailable -> BoardMessage(sNeedsConn, warning = true)
                                            FamilyOutcome.Failed -> BoardMessage(sFamFailed, warning = true)
                                        }
                                    }
                                },
                                enabled = !busy && joinCode.isNotBlank(),
                            ) { Text(stringResource(R.string.board_family_join)) }
                        }
                    }
                }
                if (busy) CircularProgressIndicator(Modifier.padding(top = 4.dp))
            }
        }

        // ---- Board rows ---------------------------------------------------------------------------
        item(key = "list-title") {
            Text(stringResource(R.string.board_list_title), style = MaterialTheme.typography.titleLarge)
        }
        if (snapshot.entries.isEmpty()) {
            item(key = "empty") {
                Text(
                    stringResource(R.string.board_list_empty),
                    style = MaterialTheme.typography.bodyLarge,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else {
            items(snapshot.entries, key = { it.personKey }) { entry ->
                BoardEntryCard(
                    entry = entry,
                    lang = lang,
                    nowMs = nowMs,
                    updates = snapshot.history[entry.personKey]?.count ?: 1,
                    onCopyCode = { copyToClipboard(context, entry.code); message = BoardMessage(sCopied) },
                    onRemove = { scope.launch { repo.removeEntry(entry.personKey) } },
                    onOpenHistory = { historyFor = entry.personKey },
                )
            }
            item(key = "clear") {
                TextButton(onClick = { confirmClear = true }) { Text(stringResource(R.string.board_clear)) }
            }
        }
    }

    historyFor?.let { key ->
        val entry = snapshot.entries.firstOrNull { it.personKey == key }
        if (entry == null) {
            LaunchedEffect(key) { historyFor = null }
        } else {
            BoardHistorySheet(
                entry = entry,
                history = snapshot.history[key],
                lang = lang,
                nowMs = nowMs,
                onDismiss = { historyFor = null },
            )
        }
    }
    val myCode = snapshot.myCode
    if (showQr && myCode != null) {
        val mine = snapshot.entries.firstOrNull { BoardCodec.asciiUpper(it.code) == BoardCodec.asciiUpper(myCode) }
            ?: Board.entryFromCode(myCode, BoardOrigin.MANUAL)
        StatusQrDialog(
            code = myCode,
            summary = mine?.let { BoardText.line(it, lang, BoardText.TimeMode.RELATIVE, nowMs) } ?: myCode,
            onDismiss = { showQr = false },
        )
    }

    if (confirmLeave) {
        ConfirmDialog(
            text = stringResource(R.string.board_family_leave_confirm),
            onConfirm = {
                confirmLeave = false
                scope.launch { message = BoardMessage(if (repo.leaveFamily()) sLeft else sLeftOffline) }
            },
            onDismiss = { confirmLeave = false },
        )
    }
    if (confirmClear) {
        ConfirmDialog(
            text = stringResource(R.string.board_clear_confirm),
            onConfirm = {
                confirmClear = false
                scope.launch { repo.clearLocal() }
            },
            onDismiss = { confirmClear = false },
        )
    }
}

@Composable
private fun SectionCard(
    title: String,
    icon: (@Composable () -> Unit)? = null,
    content: @Composable () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                icon?.invoke()
                Text(title, style = MaterialTheme.typography.titleMedium)
            }
            content()
        }
    }
}

@Composable
private fun MessageRow(m: BoardMessage) {
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .semantics { liveRegion = LiveRegionMode.Polite },
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.cardColors(
            containerColor = if (m.warning) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer,
        ),
    ) {
        Text(
            m.text,
            style = MaterialTheme.typography.bodyMedium,
            color = if (m.warning) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.onSecondaryContainer,
            modifier = Modifier.padding(12.dp),
        )
    }
}

@Composable
private fun ConfirmDialog(text: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        text = { Text(text) },
        confirmButton = { TextButton(onClick = onConfirm) { Text(stringResource(R.string.board_confirm)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.board_cancel)) } },
    )
}

private fun readClipboard(context: Context): String? = try {
    val cm = context.getSystemService(ClipboardManager::class.java)
    cm?.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()?.takeIf { it.isNotBlank() }
} catch (t: Throwable) {
    Log.w("IrisBoard", "Clipboard read failed", t)
    null
}

private fun copyToClipboard(context: Context, text: String) {
    try {
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Iris", text))
    } catch (t: Throwable) {
        Log.w("IrisBoard", "Clipboard write failed", t)
    }
}

/** Opens the system share sheet; the user picks the app and sends. */
private fun shareText(context: Context, text: String, title: String) {
    try {
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        context.startActivity(Intent.createChooser(send, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (t: Throwable) {
        Log.w("IrisBoard", "Share failed", t)
    }
}
