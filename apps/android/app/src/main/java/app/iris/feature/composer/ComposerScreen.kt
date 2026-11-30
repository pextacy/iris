package app.iris.feature.composer

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.EditNote
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Translate
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedIconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.iris.LocalAppContainer
import app.iris.feature.board.BoardRepository
import app.iris.R
import app.iris.firebase.OnDeviceState
import app.iris.ui.CodeTextStyle
import app.iris.ui.LocalIrisStatusColors
import app.iris.ui.SourceBadge
import kotlinx.coroutines.launch

/**
 * Safe-status composer (PRD section 2). Works fully offline: the AI path is optional, the manual form is
 * always available, and the user always sends the SMS themselves through the system composer.
 */
@Composable
fun ComposerScreen(modifier: Modifier = Modifier) {
    val container = LocalAppContainer.current
    val uiLang = LocalConfiguration.current.locales[0]?.language ?: "en"
    val isTurkish = uiLang == "tr"
    val vm: ComposerViewModel = viewModel {
        ComposerViewModel(
            ai = container.ai,
            readPrompt = container::readPrompt,
            store = LastStatusStore.get(container.appContext),
            initialLineLang = if (isTurkish) SmsText.LineLang.TR else SmsText.LineLang.EN,
            publishToBoard = { code -> BoardRepository.get(container).publishOwn(code) },
        )
    }
    val state by vm.state.collectAsStateWithLifecycle()
    val onDevice by container.ai.onDevice.collectAsStateWithLifecycle()
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    val config by container.remoteConfig.config.collectAsStateWithLifecycle()
    // The translated line is an online-only extra; offline the control is hidden.
    val translateAvailable = online && container.firebaseAvailable && config.featureTranslate && vm.canTranslate
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    fun toast(msg: String) {
        scope.launch { snackbar.currentSnackbarData?.dismiss(); snackbar.showSnackbar(msg) }
    }

    val msgCopied = stringResource(R.string.composer_copied)
    val msgNoSmsApp = stringResource(R.string.composer_no_sms_app)
    val msgVoiceNoMatch = stringResource(R.string.composer_voice_no_match)
    val msgVoiceUnavailable = stringResource(R.string.composer_voice_unavailable)
    val msgVoiceNetwork = stringResource(R.string.composer_voice_network)
    val msgLocNotDeclared = stringResource(R.string.composer_location_not_in_build)
    val msgLocDenied = stringResource(R.string.composer_location_denied)
    val msgLocOff = stringResource(R.string.composer_location_off)
    val msgLocTimeout = stringResource(R.string.composer_location_timeout)
    val msgLocFailed = stringResource(R.string.composer_location_failed)
    val shareTitle = stringResource(R.string.composer_share_title)

    val voice = rememberVoiceInput(
        languageTag = if (isTurkish) "tr-TR" else "en-US",
        onPartial = { vm.onInputChange(it) },
        onFinal = { text ->
            val current = vm.state.value.input
            // Partial results already replaced the field; append only if the user had typed before.
            vm.onInputChange(if (current.isBlank() || text.startsWith(current) || current.startsWith(text)) text else "$current $text")
        },
    )
    val voiceError = voice.error
    LaunchedEffect(voiceError) {
        if (voiceError != null) {
            toast(
                when (voiceError) {
                    VoiceError.NO_MATCH -> msgVoiceNoMatch
                    VoiceError.NETWORK -> msgVoiceNetwork
                    else -> msgVoiceUnavailable
                },
            )
            voice.clearError()
        }
    }

    val location = rememberLocationAdder { outcome ->
        when (outcome) {
            is LocationOutcome.Added -> vm.setLocation(outcome.location)
            LocationOutcome.NotDeclared -> toast(msgLocNotDeclared)
            LocationOutcome.Denied -> toast(msgLocDenied)
            LocationOutcome.ProvidersOff -> toast(msgLocOff)
            LocationOutcome.Timeout -> toast(msgLocTimeout)
            LocationOutcome.Failed -> toast(msgLocFailed)
        }
    }

    Box(modifier = modifier.fillMaxSize()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                stringResource(R.string.composer_title),
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.semantics { heading() },
            )

            when (state.phase) {
                ComposerViewModel.Phase.INPUT -> InputSection(
                    input = state.input,
                    onInput = vm::onInputChange,
                    listening = voice.listening,
                    onMic = { if (voice.listening) voice.stop() else voice.start() },
                    aiHint = aiHint(onDevice, online, container.firebaseAvailable),
                    onExtract = { vm.extract(if (isTurkish) "tr" else "en") },
                    onManual = vm::startManual,
                )

                ComposerViewModel.Phase.EXTRACTING -> ExtractingSection(onCancel = vm::cancelExtract)

                ComposerViewModel.Phase.REVIEW -> ReviewSection(
                    state = state,
                    vm = vm,
                    translateAvailable = translateAvailable,
                    locationBusy = location.busy,
                    onAddLocation = location::request,
                    onSms = {
                        vm.prepareHandOff()?.let { body ->
                            if (!openSmsComposer(context, body)) {
                                copyToClipboard(context, body)
                                toast(msgNoSmsApp)
                            }
                        }
                    },
                    onCopy = {
                        vm.prepareHandOff()?.let { body ->
                            copyToClipboard(context, body)
                            toast(msgCopied)
                        }
                    },
                    onShare = {
                        vm.prepareHandOff()?.let { body -> shareText(context, body, shareTitle) }
                    },
                )
            }

            Text(
                stringResource(R.string.composer_footer_privacy),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Spacer(Modifier.size(56.dp))
        }
        SnackbarHost(snackbar, modifier = Modifier.align(Alignment.BottomCenter).padding(12.dp))
    }
}

// ------------------------------------------------------------------------------------------------ input

@Composable
private fun aiHint(onDevice: OnDeviceState, online: Boolean, firebase: Boolean): String = when {
    !firebase -> stringResource(R.string.composer_ai_hint_none)
    onDevice == OnDeviceState.Available -> stringResource(R.string.composer_ai_hint_on_device)
    online -> stringResource(R.string.composer_ai_hint_cloud)
    else -> stringResource(R.string.composer_ai_hint_none_offline)
}

@Composable
private fun InputSection(
    input: String,
    onInput: (String) -> Unit,
    listening: Boolean,
    onMic: () -> Unit,
    aiHint: String,
    onExtract: () -> Unit,
    onManual: () -> Unit,
) {
    Text(stringResource(R.string.composer_input_intro), style = MaterialTheme.typography.bodyLarge)
    OutlinedTextField(
        value = input,
        onValueChange = onInput,
        modifier = Modifier.fillMaxWidth().heightIn(min = 140.dp),
        label = { Text(stringResource(R.string.composer_input_label)) },
        placeholder = { Text(stringResource(R.string.composer_input_placeholder)) },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences, imeAction = ImeAction.Default),
        trailingIcon = {
            if (input.isNotEmpty()) {
                IconButton(onClick = { onInput("") }) {
                    Icon(Icons.Filled.Clear, contentDescription = stringResource(R.string.action_clear))
                }
            }
        },
    )
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        val micLabel = stringResource(if (listening) R.string.composer_voice_stop else R.string.composer_voice_start)
        FilledTonalButton(onClick = onMic, modifier = Modifier.heightIn(min = 56.dp)) {
            Icon(if (listening) Icons.Filled.Stop else Icons.Filled.Mic, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text(micLabel)
        }
        if (listening) {
            CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 3.dp)
            Text(stringResource(R.string.composer_voice_listening), style = MaterialTheme.typography.bodyMedium)
        }
    }
    Button(
        onClick = onExtract,
        enabled = input.isNotBlank() && !listening,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
    ) { Text(stringResource(R.string.composer_action_extract)) }
    Text(aiHint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    OutlinedButton(onClick = onManual, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)) {
        Icon(Icons.Filled.EditNote, contentDescription = null)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.composer_action_manual))
    }
}

@Composable
private fun ExtractingSection(onCancel: () -> Unit) {
    Row(
        modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        CircularProgressIndicator()
        Text(stringResource(R.string.composer_extracting), style = MaterialTheme.typography.bodyLarge)
    }
    TextButton(onClick = onCancel) { Text(stringResource(R.string.composer_action_cancel_to_form)) }
}

// ------------------------------------------------------------------------------------------------ review

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReviewSection(
    state: ComposerViewModel.UiState,
    vm: ComposerViewModel,
    translateAvailable: Boolean,
    locationBusy: Boolean,
    onAddLocation: () -> Unit,
    onSms: () -> Unit,
    onCopy: () -> Unit,
    onShare: () -> Unit,
) {
    val form = state.form

    state.fallback?.let { reason ->
        NoticeCard(
            stringResource(
                when (reason) {
                    StatusExtractor.Reason.NO_AI -> R.string.composer_fallback_no_ai
                    StatusExtractor.Reason.NO_PROMPT -> R.string.composer_fallback_no_ai
                    StatusExtractor.Reason.INVALID_OUTPUT -> R.string.composer_fallback_invalid
                },
            ),
        )
    }

    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            stringResource(R.string.composer_review_title),
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.semantics { heading() },
        )
        state.aiSource?.let { SourceBadge(it) }
    }
    Text(
        stringResource(if (state.aiSource != null) R.string.composer_review_check_ai else R.string.composer_review_check_manual),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    if (state.input.isNotBlank()) {
        Text(
            stringResource(R.string.composer_your_message, state.input.take(200)),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }

    // State
    SectionLabel(stringResource(R.string.composer_field_state))
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        StatusLetter.entries.forEach { s ->
            val selected = form.state == s
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(min = 52.dp)
                    .selectable(selected = selected, role = Role.RadioButton, onClick = { vm.editForm { it.copy(state = s) } }),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                RadioButton(selected = selected, onClick = null)
                Spacer(Modifier.width(8.dp))
                Column {
                    Text(stringResource(s.label), style = MaterialTheme.typography.bodyLarge, color = stateColor(s))
                    Text(
                        stringResource(s.hint),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    }

    // People / injured
    CountField(
        label = stringResource(R.string.composer_field_people),
        value = form.people,
        onChange = { v -> vm.editForm { it.copy(people = v) } },
    )
    CountField(
        label = stringResource(R.string.composer_field_injured),
        value = form.injured,
        onChange = { v -> vm.editForm { it.copy(injured = v) } },
    )

    // Building
    SectionLabel(stringResource(R.string.composer_field_building))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(
            selected = form.building == null,
            onClick = { vm.editForm { it.copy(building = null) } },
            label = { Text(stringResource(R.string.composer_not_stated)) },
            modifier = Modifier.heightIn(min = MIN_TOUCH),
        )
        BuildingValue.entries.forEach { b ->
            FilterChip(
                selected = form.building == b.value,
                onClick = { vm.editForm { it.copy(building = b.value) } },
                label = { Text(stringResource(b.label)) },
                modifier = Modifier.heightIn(min = MIN_TOUCH),
                leadingIcon = if (form.building == b.value) {
                    { Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(18.dp)) }
                } else null,
            )
        }
    }

    // Needs
    SectionLabel(stringResource(R.string.composer_field_needs))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NeedLetter.entries.forEach { n ->
            val on = n in form.needs
            FilterChip(
                selected = on,
                onClick = { vm.editForm { f -> f.copy(needs = if (on) f.needs - n else f.needs + n) } },
                label = { Text(stringResource(n.label)) },
                modifier = Modifier.heightIn(min = MIN_TOUCH),
                leadingIcon = if (on) {
                    { Icon(Icons.Filled.Check, contentDescription = null, modifier = Modifier.size(18.dp)) }
                } else null,
            )
        }
    }

    // Name
    OutlinedTextField(
        value = form.name,
        onValueChange = { v -> vm.editForm { it.copy(name = v.take(40)) } },
        modifier = Modifier.fillMaxWidth(),
        singleLine = true,
        label = { Text(stringResource(R.string.composer_field_name)) },
        supportingText = { Text(stringResource(R.string.composer_field_name_help)) },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
    )

    // Location (explicit user action only)
    SectionLabel(stringResource(R.string.composer_field_location))
    val loc = state.location
    if (loc == null) {
        OutlinedButton(onClick = onAddLocation, enabled = !locationBusy, modifier = Modifier.heightIn(min = 52.dp)) {
            if (locationBusy) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
            } else {
                Icon(Icons.Filled.LocationOn, contentDescription = null)
            }
            Spacer(Modifier.width(8.dp))
            Text(stringResource(if (locationBusy) R.string.composer_location_finding else R.string.composer_location_add))
        }
        Text(
            stringResource(R.string.composer_location_note),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AssistChip(
                onClick = {},
                label = {
                    Text(
                        loc.accuracyMeters?.let { stringResource(R.string.composer_location_added_acc, loc.geohash, it.toInt()) }
                            ?: stringResource(R.string.composer_location_added, loc.geohash),
                    )
                },
                leadingIcon = { Icon(Icons.Filled.LocationOn, contentDescription = null) },
            )
            TextButton(onClick = { vm.setLocation(null) }) { Text(stringResource(R.string.composer_location_remove)) }
        }
    }

    // Preview
    PreviewCard(state = state, onLineLang = vm::setLineLang, onRefreshTime = vm::refreshTime) {
        if (translateAvailable || state.extraLine != null) {
            ExtraLineSection(state = state, vm = vm, translateAvailable = translateAvailable)
        }
    }

    val canSend = state.preview?.fits == true
    Button(onClick = onSms, enabled = canSend, modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp)) {
        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = null)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.composer_action_sms))
    }
    Text(
        stringResource(R.string.composer_sms_note),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
        OutlinedButton(onClick = onCopy, enabled = canSend, modifier = Modifier.weight(1f).heightIn(min = 52.dp)) {
            Icon(Icons.Filled.ContentCopy, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.action_copy))
        }
        OutlinedButton(onClick = onShare, enabled = canSend, modifier = Modifier.weight(1f).heightIn(min = 52.dp)) {
            Icon(Icons.Filled.Share, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.composer_action_share))
        }
    }
    if (state.savedAt != null) {
        Text(
            stringResource(R.string.composer_saved_for_board),
            style = MaterialTheme.typography.bodyMedium,
            color = LocalIrisStatusColors.current.safe,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
    }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = vm::backToInput) { Text(stringResource(R.string.composer_action_edit_message)) }
        TextButton(onClick = vm::reset) { Text(stringResource(R.string.composer_action_start_over)) }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PreviewCard(
    state: ComposerViewModel.UiState,
    onLineLang: (SmsText.LineLang) -> Unit,
    onRefreshTime: () -> Unit,
    extra: @Composable () -> Unit = {},
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                stringResource(R.string.composer_preview_title),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.semantics { heading() },
            )
            val preview = state.preview
            if (preview == null) {
                Row(
                    modifier = Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Icon(Icons.Filled.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                    Text(stringResource(R.string.composer_preview_invalid), color = MaterialTheme.colorScheme.error)
                }
                state.problems.take(4).forEach { p ->
                    Text(
                        "${p.field.ifEmpty { "-" }}: ${p.message}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                return@Column
            }
            // One merged, polite live node: TalkBack reads code, SMS text and length together when they change.
            Column(
                modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(preview.code, style = CodeTextStyle, color = MaterialTheme.colorScheme.primary)
                Text(preview.body, style = MaterialTheme.typography.bodyMedium)
                val counter = stringResource(R.string.composer_preview_counter, preview.septets, SmsText.BUDGET)
                Text(
                    if (preview.fits) counter else stringResource(R.string.composer_preview_too_long, counter),
                    style = MaterialTheme.typography.labelMedium,
                    color = if (preview.fits) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.error,
                )
            }
            SectionLabel(stringResource(R.string.composer_line_lang))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                FilterChip(
                    selected = state.lineLang == SmsText.LineLang.TR,
                    onClick = { onLineLang(SmsText.LineLang.TR) },
                    label = { Text(stringResource(R.string.settings_language_tr)) },
                    modifier = Modifier.heightIn(min = MIN_TOUCH),
                )
                FilterChip(
                    selected = state.lineLang == SmsText.LineLang.EN,
                    onClick = { onLineLang(SmsText.LineLang.EN) },
                    label = { Text(stringResource(R.string.settings_language_en)) },
                    modifier = Modifier.heightIn(min = MIN_TOUCH),
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.composer_preview_time, state.t.replace('T', ' ').removeSuffix(":00Z") + " UTC"),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = onRefreshTime) {
                    Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.composer_preview_refresh_time))
                }
            }
            extra()
        }
    }
}

// ------------------------------------------------------------------------------------------------ pieces

private val MIN_TOUCH = 48.dp

@Composable
private fun SectionLabel(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.titleSmall,
        color = MaterialTheme.colorScheme.onSurface,
        modifier = Modifier.semantics { heading() },
    )
}

/**
 * Optional "Add line in <language>" (online only). Translates the human line, never the code, and shows how it
 * fitted the 160-char budget so the user reviews it before opening the SMS composer.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ExtraLineSection(state: ComposerViewModel.UiState, vm: ComposerViewModel, translateAvailable: Boolean) {
    SectionLabel(stringResource(R.string.composer_extra_title))
    if (translateAvailable) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            state.extraLangOptions.forEach { l ->
                FilterChip(
                    selected = state.extraLang?.code == l.code,
                    onClick = { vm.setExtraLang(if (state.extraLang?.code == l.code) null else l) },
                    label = { Text(l.label) },
                    modifier = Modifier.heightIn(min = MIN_TOUCH),
                )
            }
        }
        val target = state.extraLang
        if (target != null && state.extraLine == null) {
            FilledTonalButton(
                onClick = vm::translateExtraLine,
                enabled = !state.translatingExtra && state.preview != null,
                modifier = Modifier.heightIn(min = MIN_TOUCH),
            ) {
                Icon(Icons.Filled.Translate, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.composer_extra_add, target.label))
            }
        }
    }
    val extra = state.extraLine
    Column(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        when {
            state.translatingExtra -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.dp)
                Text(stringResource(R.string.composer_extra_translating), style = MaterialTheme.typography.bodySmall)
            }
            state.extraFailure != null -> Text(
                stringResource(
                    when (state.extraFailure) {
                        ComposerViewModel.ExtraFailure.NO_AI -> R.string.composer_extra_failed_ai
                        ComposerViewModel.ExtraFailure.INVALID_OUTPUT -> R.string.composer_extra_failed_invalid
                        ComposerViewModel.ExtraFailure.NOT_SMS_SAFE -> R.string.composer_extra_failed_not_sms
                    },
                ),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
            extra != null -> {
                val fit = state.preview?.extraFit ?: SmsText.ExtraFit.NONE
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        stringResource(
                            when (fit) {
                                SmsText.ExtraFit.SHORTENED -> R.string.composer_extra_shortened
                                SmsText.ExtraFit.DROPPED, SmsText.ExtraFit.NONE -> R.string.composer_extra_dropped
                                SmsText.ExtraFit.FULL -> R.string.composer_extra_added
                            },
                            extra.lang.label,
                        ),
                        style = MaterialTheme.typography.bodySmall,
                        color = if (fit == SmsText.ExtraFit.FULL || fit == SmsText.ExtraFit.SHORTENED) {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        } else {
                            MaterialTheme.colorScheme.error
                        },
                        modifier = Modifier.weight(1f),
                    )
                    SourceBadge(extra.source)
                }
            }
        }
    }
    if (extra != null) {
        TextButton(onClick = vm::removeExtraLine, modifier = Modifier.heightIn(min = MIN_TOUCH)) {
            Text(stringResource(R.string.composer_extra_remove))
        }
    }
}

@Composable
private fun NoticeCard(text: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
        // Polite live region: TalkBack announces when automatic reading failed and the form opened instead.
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
    ) {
        Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Icons.Filled.EditNote, contentDescription = null, tint = MaterialTheme.colorScheme.onSecondaryContainer)
            Text(text, color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** 0-9 stepper with an explicit "not stated" state (null = field left out of the code). */
@Composable
private fun CountField(label: String, value: Int?, onChange: (Int?) -> Unit) {
    val decrease = stringResource(R.string.composer_decrease, label)
    val increase = stringResource(R.string.composer_increase, label)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        SectionLabel(label)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedIconButton(
                onClick = { onChange(((value ?: 0) - 1).coerceAtLeast(0)) },
                enabled = value != null && value > 0,
                modifier = Modifier.size(52.dp),
            ) { Icon(Icons.Filled.Remove, contentDescription = decrease) }
            Text(
                value?.toString() ?: "–",
                style = MaterialTheme.typography.headlineSmall,
                modifier = Modifier.width(32.dp),
            )
            OutlinedIconButton(
                onClick = { onChange(((value ?: -1) + 1).coerceAtMost(9)) },
                enabled = value == null || value < 9,
                modifier = Modifier.size(52.dp),
            ) { Icon(Icons.Filled.Add, contentDescription = increase) }
            FilterChip(
                selected = value == null,
                onClick = { onChange(null) },
                label = { Text(stringResource(R.string.composer_not_stated)) },
                modifier = Modifier.heightIn(min = MIN_TOUCH),
            )
        }
    }
}

@Composable
private fun stateColor(s: StatusLetter): Color {
    val c = LocalIrisStatusColors.current
    return when (s) {
        StatusLetter.S -> c.safe
        StatusLetter.H -> c.help
        StatusLetter.T -> c.trapped
        StatusLetter.I -> c.injured
        StatusLetter.U -> c.unknown
    }
}

// ------------------------------------------------------------------------------------------------ intents

/** Opens the system SMS composer with the body. The user picks the recipient and presses send. */
private fun openSmsComposer(context: Context, body: String): Boolean {
    val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:"))
        .putExtra("sms_body", body)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return try {
        context.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }
}

private fun copyToClipboard(context: Context, text: String) {
    val cm = context.getSystemService(ClipboardManager::class.java) ?: return
    runCatching { cm.setPrimaryClip(ClipData.newPlainText("Iris", text)) }
}

private fun shareText(context: Context, text: String, title: String) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
    val chooser = Intent.createChooser(send, title).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    runCatching { context.startActivity(chooser) }
}
