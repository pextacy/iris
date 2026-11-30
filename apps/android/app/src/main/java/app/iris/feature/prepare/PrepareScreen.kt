package app.iris.feature.prepare

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CloudDownload
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FormatQuote
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Sms
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.iris.LocalAppContainer
import app.iris.feature.board.BoardRepository
import app.iris.R
import app.iris.ui.CodeTextStyle
import app.iris.ui.LocalIrisStatusColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

/**
 * Prepare mode (before a disaster): household plan (members, meeting points, out-of-area and in-city contacts)
 * and a go-bag checklist quoted from the stored guide pack with passage ids. Everything is stored on the phone
 * and works offline; syncing the plan to the family is optional and needs Firebase plus a connection.
 */
@Composable
fun PrepareScreen(modifier: Modifier = Modifier) {
    val container = LocalAppContainer.current
    val store = remember { PrepareStore.get(container.appContext) }
    val sync = remember { PlanSync(container.auth) }
    val state by store.state.collectAsStateWithLifecycle()
    val board by BoardRepository.get(container).state.collectAsStateWithLifecycle()

    // Pre-fill the plan's family id from the family joined on the board (the user can still edit it).
    LaunchedEffect(board.familyId) {
        val joined = board.familyId
        if (!joined.isNullOrBlank()) store.update { s -> if (s.familyId.isBlank()) s.copy(familyId = joined) else s }
    }

    val lang = GuideContent.packLang(LocalConfiguration.current.locales[0].language)
    val load by produceState<ContentLoad>(ContentLoad.Loading, lang) {
        value = ContentLoad.Done(withContext(Dispatchers.IO) { GuideContent.build(container.readGuidePack(lang)) })
    }
    val content = (load as? ContentLoad.Done)?.content

    var tab by rememberSaveable { mutableIntStateOf(0) }
    Column(modifier.fillMaxSize()) {
        PrimaryTabRow(selectedTabIndex = tab, containerColor = MaterialTheme.colorScheme.background) {
            Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text(stringResource(R.string.prepare_tab_plan)) })
            Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text(stringResource(R.string.prepare_tab_bag)) })
        }
        when (tab) {
            0 -> PlanTab(state, content, store, sync)
            else -> GoBagTab(state, load, store)
        }
    }
}

private sealed interface ContentLoad {
    data object Loading : ContentLoad
    data class Done(val content: PrepareContent?) : ContentLoad
}

private val listPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 32.dp)

// ---------------------------------------------------------------------------------------------------------
// Plan tab
// ---------------------------------------------------------------------------------------------------------

@Composable
private fun PlanTab(state: PrepareState, content: PrepareContent?, store: PrepareStore, sync: PlanSync) {
    val plan = state.plan
    var editing by remember { mutableStateOf<PlanMember?>(null) }

    LazyColumn(contentPadding = listPadding, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item {
            SectionHeader(stringResource(R.string.prepare_plan_title), stringResource(R.string.prepare_plan_intro))
        }
        tipsItem(content, PlanTopic.OVERVIEW)

        // Members
        item {
            SectionCard(stringResource(R.string.prepare_members_title)) {
                if (plan.members.isEmpty()) {
                    Text(stringResource(R.string.prepare_members_empty), style = MaterialTheme.typography.bodyMedium)
                }
                plan.members.forEach { m ->
                    MemberRow(m, onEdit = { editing = m })
                    HorizontalDivider()
                }
                FilledTonalButton(onClick = { editing = PlanMember() }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Icon(Icons.Filled.Add, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.prepare_members_add))
                }
            }
        }
        tipsItem(content, PlanTopic.MEMBERS)

        // Meeting points
        item {
            SectionCard(stringResource(R.string.prepare_meeting_title)) {
                Text(stringResource(R.string.prepare_meeting_intro), style = MaterialTheme.typography.bodyMedium)
                MeetingKind.entries.forEach { kind ->
                    MeetingFields(plan.meeting(kind)) { updated ->
                        store.updatePlan { p ->
                            p.copy(meetingPoints = MeetingKind.entries.map { k -> if (k == kind) updated else p.meeting(k) })
                        }
                    }
                }
            }
        }
        tipsItem(content, PlanTopic.MEETING)
        tipsItem(content, PlanTopic.ASSEMBLY)

        // Contacts
        item {
            SectionCard(stringResource(R.string.prepare_out_of_area_title)) {
                Text(stringResource(R.string.prepare_out_of_area_intro), style = MaterialTheme.typography.bodyMedium)
                ContactFields(plan.outOfArea) { c -> store.updatePlan { it.copy(outOfArea = c) } }
            }
        }
        tipsItem(content, PlanTopic.OUT_OF_AREA)
        item {
            SectionCard(stringResource(R.string.prepare_in_city_title)) {
                Text(stringResource(R.string.prepare_in_city_intro), style = MaterialTheme.typography.bodyMedium)
                ContactFields(plan.inCity) { c -> store.updatePlan { it.copy(inCity = c) } }
            }
        }
        tipsItem(content, PlanTopic.IN_CITY)
        tipsItem(content, PlanTopic.COMMUNICATION)

        // Share
        item { ShareCard(plan) }
        item { SafeMessageCard(plan) }

        // Optional family sync
        item { SyncCard(state, store, sync) }

        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                plan.updatedAt?.let {
                    Text(
                        stringResource(R.string.prepare_plan_updated, formatTime(it)),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Text(
                    stringResource(R.string.prepare_stored_locally),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Text(
                    stringResource(R.string.disclaimer_not_official),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }

    editing?.let { member ->
        MemberDialog(
            initial = member,
            isNew = plan.members.none { it.id == member.id },
            onDismiss = { editing = null },
            onSave = { saved ->
                store.updatePlan { p ->
                    val exists = p.members.any { it.id == saved.id }
                    p.copy(members = if (exists) p.members.map { if (it.id == saved.id) saved else it } else p.members + saved)
                }
                editing = null
            },
            onDelete = {
                store.updatePlan { p -> p.copy(members = p.members.filterNot { it.id == member.id }) }
                editing = null
            },
        )
    }
}

@Composable
private fun MemberRow(member: PlanMember, onEdit: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f).padding(vertical = 6.dp)) {
            Text(member.name.ifBlank { "—" }, style = MaterialTheme.typography.titleMedium)
            if (member.phone.isNotBlank()) Text(member.phone, style = CodeTextStyle)
            if (member.notes.isNotBlank()) {
                Text(
                    member.notes,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        IconButton(onClick = onEdit) {
            Icon(Icons.Filled.Edit, contentDescription = stringResource(R.string.prepare_members_edit_cd, member.name))
        }
    }
}

@Composable
private fun MemberDialog(
    initial: PlanMember,
    isNew: Boolean,
    onDismiss: () -> Unit,
    onSave: (PlanMember) -> Unit,
    onDelete: () -> Unit,
) {
    var name by rememberSaveable(initial.id) { mutableStateOf(initial.name) }
    var phone by rememberSaveable(initial.id) { mutableStateOf(initial.phone) }
    var notes by rememberSaveable(initial.id) { mutableStateOf(initial.notes) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = {
            Text(stringResource(if (isNew) R.string.prepare_members_add else R.string.prepare_members_edit))
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = name,
                    onValueChange = { name = it.take(60) },
                    label = { Text(stringResource(R.string.prepare_field_name)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = phone,
                    onValueChange = { phone = it.take(30) },
                    label = { Text(stringResource(R.string.prepare_field_phone)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = notes,
                    onValueChange = { notes = it.take(200) },
                    label = { Text(stringResource(R.string.prepare_field_member_notes)) },
                    supportingText = { Text(stringResource(R.string.prepare_field_member_notes_hint)) },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(
                enabled = name.isNotBlank(),
                onClick = { onSave(initial.copy(name = name.trim(), phone = phone.trim(), notes = notes.trim())) },
            ) { Text(stringResource(R.string.action_save)) }
        },
        dismissButton = {
            Row {
                if (!isNew) {
                    TextButton(onClick = onDelete) {
                        Text(stringResource(R.string.prepare_action_remove), color = MaterialTheme.colorScheme.error)
                    }
                }
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.prepare_action_cancel)) }
            }
        },
    )
}

@Composable
private fun MeetingFields(point: MeetingPoint, onChange: (MeetingPoint) -> Unit) {
    val (title, hint) = when (point.kind) {
        MeetingKind.NEAR_HOME -> R.string.prepare_meeting_near_home to R.string.prepare_meeting_near_home_hint
        MeetingKind.OUTSIDE_AREA -> R.string.prepare_meeting_outside to R.string.prepare_meeting_outside_hint
        MeetingKind.ASSEMBLY_AREA -> R.string.prepare_meeting_assembly to R.string.prepare_meeting_assembly_hint
    }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(stringResource(title), style = MaterialTheme.typography.titleSmall)
        SyncedTextField(
            storeValue = point.place,
            onValueChange = { onChange(point.copy(place = it.take(200))) },
            label = stringResource(R.string.prepare_field_place),
            supporting = stringResource(hint),
        )
        SyncedTextField(
            storeValue = point.notes,
            onValueChange = { onChange(point.copy(notes = it.take(200))) },
            label = stringResource(R.string.prepare_field_place_notes),
        )
    }
}

@Composable
private fun ContactFields(contact: PlanContact, onChange: (PlanContact) -> Unit) {
    SyncedTextField(
        storeValue = contact.name,
        onValueChange = { onChange(contact.copy(name = it.take(60))) },
        label = stringResource(R.string.prepare_field_name),
        capitalization = KeyboardCapitalization.Words,
    )
    SyncedTextField(
        storeValue = contact.phone,
        onValueChange = { onChange(contact.copy(phone = it.take(30))) },
        label = stringResource(R.string.prepare_field_phone),
        keyboardType = KeyboardType.Phone,
    )
    SyncedTextField(
        storeValue = contact.city,
        onValueChange = { onChange(contact.copy(city = it.take(60))) },
        label = stringResource(R.string.prepare_field_city),
        capitalization = KeyboardCapitalization.Words,
    )
}

/**
 * Text field with local state so typing never lags the store, while external changes (a pulled family plan)
 * still replace what is shown.
 */
@Composable
private fun SyncedTextField(
    storeValue: String,
    onValueChange: (String) -> Unit,
    label: String,
    supporting: String? = null,
    keyboardType: KeyboardType = KeyboardType.Text,
    capitalization: KeyboardCapitalization = KeyboardCapitalization.Sentences,
) {
    var text by remember { mutableStateOf(storeValue) }
    LaunchedEffect(storeValue) { if (storeValue != text) text = storeValue }
    OutlinedTextField(
        value = text,
        onValueChange = { text = it; onValueChange(it) },
        label = { Text(label) },
        supportingText = supporting?.let { s -> @Composable { Text(s) } },
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = keyboardType, capitalization = capitalization),
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
private fun ShareCard(plan: HouseholdPlan) {
    val context = LocalContext.current
    var message by remember { mutableStateOf<String?>(null) }
    val noApp = stringResource(R.string.prepare_share_no_app)
    SectionCard(stringResource(R.string.prepare_share_title)) {
        Text(stringResource(R.string.prepare_share_intro), style = MaterialTheme.typography.bodyMedium)
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(
                enabled = !plan.isEmpty,
                onClick = {
                    val text = planText(context, plan)
                    if (!openSmsComposer(context, plan.outOfArea.phone, text)) message = noApp
                },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Icon(Icons.Filled.Sms, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(
                    stringResource(
                        if (plan.outOfArea.phone.isNotBlank()) R.string.prepare_share_sms_contact else R.string.prepare_share_sms
                    )
                )
            }
            OutlinedButton(
                enabled = !plan.isEmpty,
                onClick = { if (!openShareSheet(context, planText(context, plan))) message = noApp },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Icon(Icons.Filled.Share, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.prepare_share_other))
            }
        }
        Text(
            stringResource(R.string.prepare_share_you_send),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SafeMessageCard(plan: HouseholdPlan) {
    val context = LocalContext.current
    val lineLang = SafeTemplate.lineLangFor(LocalConfiguration.current.locales[0].language)
    val nameOptions = plan.members.map { it.name.trim() }.filter { it.isNotEmpty() }.distinct()
    var name by rememberSaveable { mutableStateOf(nameOptions.firstOrNull() ?: "") }
    var people by rememberSaveable { mutableStateOf<Int?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    val noApp = stringResource(R.string.prepare_share_no_app)
    val phone = plan.outOfArea.phone.filter { it.isDigit() || it == '+' }
    // The preview uses the time at composition; the real body is rebuilt at tap so the code's time is current.
    val preview = SafeTemplate.build(name, people, lineLang)

    SectionCard(stringResource(R.string.prepare_safe_title)) {
        Text(stringResource(R.string.prepare_safe_intro), style = MaterialTheme.typography.bodyMedium)
        if (nameOptions.isNotEmpty()) {
            Text(stringResource(R.string.prepare_safe_member), style = MaterialTheme.typography.labelLarge)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                nameOptions.forEach { n ->
                    FilterChip(selected = name.trim() == n, onClick = { name = n }, label = { Text(n) })
                }
            }
        }
        OutlinedTextField(
            value = name,
            onValueChange = { name = it.take(40) },
            label = { Text(stringResource(R.string.prepare_safe_name)) },
            supportingText = { Text(stringResource(R.string.prepare_safe_name_hint)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
            modifier = Modifier.fillMaxWidth(),
        )
        Text(stringResource(R.string.prepare_safe_people), style = MaterialTheme.typography.labelLarge)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(
                selected = people == null,
                onClick = { people = null },
                label = { Text(stringResource(R.string.prepare_safe_people_none)) },
            )
            (0..9).forEach { n ->
                FilterChip(selected = people == n, onClick = { people = n }, label = { Text(n.toString()) })
            }
        }
        if (preview is SafeTemplate.Result.Ok) {
            Text(stringResource(R.string.prepare_safe_preview), style = MaterialTheme.typography.labelLarge)
            Text(preview.body, style = CodeTextStyle)
        }
        if (phone.isNotEmpty()) {
            Text(
                stringResource(
                    R.string.prepare_safe_to,
                    listOf(plan.outOfArea.name.trim(), plan.outOfArea.phone.trim()).filter { it.isNotEmpty() }.joinToString(" · "),
                ),
                style = MaterialTheme.typography.bodySmall,
            )
        } else {
            Text(stringResource(R.string.prepare_safe_no_contact), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
        }
        Button(
            enabled = phone.isNotEmpty() && preview is SafeTemplate.Result.Ok,
            onClick = {
                // Rebuilt at tap: state S, the chosen name, and the current time.
                val tpl = SafeTemplate.build(name, people, lineLang, System.currentTimeMillis())
                if (tpl is SafeTemplate.Result.Ok && !openSmsComposer(context, phone, tpl.body)) message = noApp
            },
            modifier = Modifier.heightIn(min = 48.dp),
        ) {
            Icon(Icons.Filled.Sms, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.prepare_safe_open))
        }
        Text(
            stringResource(R.string.prepare_safe_note),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        message?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
}

@Composable
private fun SyncCard(state: PrepareState, store: PrepareStore, sync: PlanSync) {
    val container = LocalAppContainer.current
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    var busy by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<PlanSync.SyncResult?>(null) }
    var pulled by remember { mutableStateOf<HouseholdPlan?>(null) }
    val colors = LocalIrisStatusColors.current

    SectionCard(stringResource(R.string.prepare_sync_title)) {
        if (!sync.available) {
            Text(stringResource(R.string.cloud_unavailable), color = colors.offline, style = MaterialTheme.typography.titleSmall)
            Text(stringResource(R.string.prepare_sync_no_firebase), style = MaterialTheme.typography.bodyMedium)
        } else {
            SyncControls(state, store, sync, online, busy, result) { b, r, p -> busy = b; result = r; if (p != null) pulled = p }
        }
    }
    pulled?.let { remote ->
        AlertDialog(
            onDismissRequest = { pulled = null },
            title = { Text(stringResource(R.string.prepare_sync_replace_title)) },
            text = {
                Text(
                    stringResource(
                        R.string.prepare_sync_replace_body,
                        remote.updatedAt?.let(::formatTime) ?: "—",
                        remote.members.size,
                    )
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    // Keep the family copy's time so both sides agree which plan is the latest.
                    store.update { it.copy(plan = remote, lastSyncedAt = nowIso()) }
                    pulled = null
                }) { Text(stringResource(R.string.prepare_sync_replace_confirm)) }
            },
            dismissButton = {
                TextButton(onClick = { pulled = null }) { Text(stringResource(R.string.prepare_action_cancel)) }
            },
        )
    }
}

@Composable
private fun SyncControls(
    state: PrepareState,
    store: PrepareStore,
    sync: PlanSync,
    online: Boolean,
    busy: Boolean,
    result: PlanSync.SyncResult?,
    onState: (busy: Boolean, result: PlanSync.SyncResult?, pulled: HouseholdPlan?) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val colors = LocalIrisStatusColors.current
    Text(stringResource(R.string.prepare_sync_intro), style = MaterialTheme.typography.bodyMedium)
    SyncedTextField(
        storeValue = state.familyId,
        onValueChange = { v -> store.update { it.copy(familyId = v.trim().take(64)) } },
        label = stringResource(R.string.prepare_sync_family_id),
        supporting = stringResource(R.string.prepare_sync_family_id_hint),
        capitalization = KeyboardCapitalization.None,
    )
    if (!online) {
        Text(stringResource(R.string.prepare_sync_offline), color = colors.offline, style = MaterialTheme.typography.bodyMedium)
    }
    val canSync = !busy && state.familyId.isNotBlank()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FilledTonalButton(
            enabled = canSync && !state.plan.isEmpty,
            onClick = {
                onState(true, result, null)
                scope.launch {
                    val r = sync.push(state.familyId, state.plan)
                    if (r == PlanSync.SyncResult.Pushed) store.update { it.copy(lastSyncedAt = nowIso()) }
                    onState(false, r, null)
                }
            },
            modifier = Modifier.heightIn(min = 48.dp),
        ) {
            Icon(Icons.Filled.CloudUpload, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.prepare_sync_push))
        }
        OutlinedButton(
            enabled = canSync,
            onClick = {
                onState(true, result, null)
                scope.launch {
                    val r = sync.pull(state.familyId, state.plan)
                    onState(false, r, (r as? PlanSync.SyncResult.Pulled)?.plan)
                }
            },
            modifier = Modifier.heightIn(min = 48.dp),
        ) {
            Icon(Icons.Filled.CloudDownload, contentDescription = null, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.prepare_sync_pull))
        }
    }
    if (busy) LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
    result?.let { r ->
        val text = when (r) {
            PlanSync.SyncResult.Pushed -> stringResource(R.string.prepare_sync_pushed)
            PlanSync.SyncResult.Queued -> stringResource(R.string.prepare_sync_queued)
            is PlanSync.SyncResult.Pulled -> stringResource(R.string.prepare_sync_pulled_found)
            PlanSync.SyncResult.LocalIsNewer -> stringResource(R.string.prepare_sync_local_newer)
            PlanSync.SyncResult.RemoteIsNewer -> stringResource(R.string.prepare_sync_remote_newer)
            PlanSync.SyncResult.NothingRemote -> stringResource(R.string.prepare_sync_nothing_remote)
            PlanSync.SyncResult.Denied -> stringResource(R.string.prepare_sync_denied)
            PlanSync.SyncResult.Unavailable -> stringResource(R.string.cloud_unavailable)
            is PlanSync.SyncResult.Failed -> stringResource(R.string.prepare_sync_failed, r.message)
        }
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
    state.lastSyncedAt?.let {
        Text(
            stringResource(R.string.prepare_sync_last, formatTime(it)),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    Text(
        stringResource(R.string.prepare_sync_privacy),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

// ---------------------------------------------------------------------------------------------------------
// Go-bag tab
// ---------------------------------------------------------------------------------------------------------

@Composable
private fun GoBagTab(state: PrepareState, load: ContentLoad, store: PrepareStore) {
    val content = (load as? ContentLoad.Done)?.content
    var newItem by rememberSaveable { mutableStateOf("") }
    var confirmReset by remember { mutableStateOf(false) }

    val guideIds = content?.allItemIds.orEmpty()
    val customIds = state.customItems.map { it.id }
    val total = guideIds.size + customIds.size
    val packed = state.packed.count { it in guideIds || it in customIds }

    LazyColumn(contentPadding = listPadding, verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item {
            SectionHeader(stringResource(R.string.prepare_bag_title), stringResource(R.string.prepare_bag_intro))
        }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    stringResource(R.string.prepare_bag_progress, packed, total),
                    style = MaterialTheme.typography.titleMedium,
                )
                LinearProgressIndicator(
                    progress = { if (total == 0) 0f else packed.toFloat() / total },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }

        when {
            load is ContentLoad.Loading -> item { LinearProgressIndicator(modifier = Modifier.fillMaxWidth()) }
            content == null -> item {
                SectionCard(stringResource(R.string.prepare_guide_missing_title)) {
                    Text(stringResource(R.string.prepare_guide_missing), style = MaterialTheme.typography.bodyMedium)
                }
            }
            else -> {
                tipsItem(content, PlanTopic.BAG_WHY)
                tipsItem(content, PlanTopic.BAG_WHERE)
                items(content.goBag, key = { it.passage.id }) { group ->
                    SectionCard(group.passage.section) {
                        group.items.forEach { entry ->
                            CheckRow(
                                label = entry.label,
                                checked = entry.id in state.packed,
                                onToggle = { on -> store.update { it.copy(packed = toggle(it.packed, entry.id, on)) } },
                            )
                        }
                        Citation(group.passage)
                        PassageToggle(group.passage)
                    }
                }
                tipsItem(content, PlanTopic.BAG_CARE)
            }
        }

        // The user's own items, kept apart from guide content.
        item {
            SectionCard(stringResource(R.string.prepare_bag_custom_title)) {
                Text(
                    stringResource(R.string.prepare_bag_custom_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                state.customItems.forEach { c ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            CheckRow(
                                label = c.text,
                                checked = c.id in state.packed,
                                onToggle = { on -> store.update { it.copy(packed = toggle(it.packed, c.id, on)) } },
                            )
                        }
                        IconButton(onClick = {
                            store.update { s ->
                                s.copy(customItems = s.customItems.filterNot { it.id == c.id }, packed = s.packed - c.id)
                            }
                        }) {
                            Icon(Icons.Filled.Delete, contentDescription = stringResource(R.string.prepare_bag_custom_remove_cd, c.text))
                        }
                    }
                }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = newItem,
                        onValueChange = { newItem = it.take(80) },
                        label = { Text(stringResource(R.string.prepare_bag_custom_add_label)) },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    FilledTonalButton(
                        enabled = newItem.isNotBlank(),
                        onClick = {
                            val text = newItem.trim()
                            store.update { it.copy(customItems = it.customItems + CustomItem(text = text)) }
                            newItem = ""
                        },
                        modifier = Modifier.heightIn(min = 48.dp),
                    ) {
                        Icon(Icons.Filled.Add, contentDescription = stringResource(R.string.prepare_bag_custom_add))
                    }
                }
            }
        }

        item {
            TextButton(enabled = packed > 0, onClick = { confirmReset = true }) {
                Text(stringResource(R.string.prepare_bag_reset))
            }
        }
    }

    if (confirmReset) {
        AlertDialog(
            onDismissRequest = { confirmReset = false },
            title = { Text(stringResource(R.string.prepare_bag_reset)) },
            text = { Text(stringResource(R.string.prepare_bag_reset_body)) },
            confirmButton = {
                TextButton(onClick = {
                    store.update { it.copy(packed = emptySet()) }
                    confirmReset = false
                }) { Text(stringResource(R.string.prepare_bag_reset_confirm)) }
            },
            dismissButton = {
                TextButton(onClick = { confirmReset = false }) { Text(stringResource(R.string.prepare_action_cancel)) }
            },
        )
    }
}

private fun toggle(set: Set<String>, id: String, on: Boolean): Set<String> = if (on) set + id else set - id

@Composable
private fun CheckRow(label: String, checked: Boolean, onToggle: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = onToggle),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = checked, onCheckedChange = null)
        Spacer(Modifier.width(12.dp))
        Text(label, style = MaterialTheme.typography.bodyLarge)
    }
}

// ---------------------------------------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------------------------------------

@Composable
private fun SectionHeader(title: String, intro: String) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(title, style = MaterialTheme.typography.headlineSmall, modifier = Modifier.semantics { heading() })
        Text(intro, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.semantics { heading() })
            content()
        }
    }
}

/** Adds one card per guide passage backing [topic]; nothing when the pack lacks them. */
private fun LazyListScope.tipsItem(content: PrepareContent?, topic: PlanTopic) {
    val tips = content?.tips(topic).orEmpty()
    if (tips.isEmpty()) return
    items(tips, key = { "tip-${topic.name}-${it.id}" }) { QuoteCard(it) }
}

/** A stored guide passage, quoted verbatim with its source. */
@Composable
private fun QuoteCard(passage: CitedPassage) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(
                    Icons.Filled.FormatQuote,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.size(18.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    stringResource(R.string.prepare_from_guide, passage.section),
                    style = MaterialTheme.typography.labelLarge,
                    color = MaterialTheme.colorScheme.primary,
                )
            }
            Text("“${passage.text}”", style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic)
            Citation(passage)
        }
    }
}

@Composable
private fun Citation(passage: CitedPassage) {
    val source = listOf(passage.publisher, passage.title).filter { it.isNotBlank() }.joinToString(" — ")
    Text(
        stringResource(R.string.prepare_citation, source.ifBlank { "—" }, passage.id),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (passage.url.isNotBlank()) {
        Text(passage.url, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun PassageToggle(passage: CitedPassage) {
    var open by rememberSaveable(passage.id) { mutableStateOf(false) }
    TextButton(onClick = { open = !open }) {
        Text(stringResource(if (open) R.string.prepare_passage_hide else R.string.prepare_passage_show))
    }
    if (open) {
        Text("“${passage.text}”", style = MaterialTheme.typography.bodyMedium, fontStyle = FontStyle.Italic)
    }
}

private fun formatTime(iso: String): String {
    val instant = parseIso(iso) ?: return iso
    return DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault()).format(instant)
}

// ---------------------------------------------------------------------------------------------------------
// Sharing: Iris prepares the text, the user sends it from the system app.
// ---------------------------------------------------------------------------------------------------------

internal fun planText(context: Context, plan: HouseholdPlan): String = buildString {
    fun line(label: Int, value: String) {
        if (value.isNotBlank()) appendLine(context.getString(label) + ": " + value.trim())
    }
    fun contact(c: PlanContact): String =
        listOf(c.name, c.phone, c.city.takeIf { it.isNotBlank() }?.let { "($it)" }.orEmpty())
            .filter { it.isNotBlank() }.joinToString(" ")

    appendLine(context.getString(R.string.prepare_text_header))
    plan.meetingPoints.forEach { p ->
        val label = when (p.kind) {
            MeetingKind.NEAR_HOME -> R.string.prepare_meeting_near_home
            MeetingKind.OUTSIDE_AREA -> R.string.prepare_meeting_outside
            MeetingKind.ASSEMBLY_AREA -> R.string.prepare_meeting_assembly
        }
        line(label, listOf(p.place, p.notes).filter { it.isNotBlank() }.joinToString(" — "))
    }
    line(R.string.prepare_out_of_area_title, contact(plan.outOfArea))
    line(R.string.prepare_in_city_title, contact(plan.inCity))
    if (plan.members.isNotEmpty()) {
        appendLine(context.getString(R.string.prepare_members_title) + ":")
        plan.members.forEach { m ->
            appendLine("- " + listOf(m.name, m.phone, m.notes).filter { it.isNotBlank() }.joinToString(" · "))
        }
    }
    append(context.getString(R.string.prepare_text_footer))
}

private fun openSmsComposer(context: Context, phone: String, body: String): Boolean = try {
    val target = phone.filter { it.isDigit() || it == '+' }
    val intent = Intent(Intent.ACTION_SENDTO, Uri.fromParts("smsto", target, null))
        .putExtra("sms_body", body)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    true
} catch (_: ActivityNotFoundException) {
    false
}

private fun openShareSheet(context: Context, text: String): Boolean = try {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    context.startActivity(
        Intent.createChooser(send, context.getString(R.string.prepare_share_other)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    )
    true
} catch (_: ActivityNotFoundException) {
    false
}
