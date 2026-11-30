package app.iris.feature.digest

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Translate
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.iris.LocalAppContainer
import app.iris.R
import app.iris.ui.SourceBadge

/**
 * Announcement digest (PRD 2, Demo step 5). The user pastes a long official announcement; online it is summarised
 * into 3 lines by the cloud-preferred model, with links only from the pasted text. Offline (or without Firebase)
 * the screen keeps the original text and its links, and the AI actions are disabled.
 */
@Composable
fun DigestScreen(modifier: Modifier = Modifier) {
    val container = LocalAppContainer.current
    val uiLang = LocalConfiguration.current.locales[0]?.language ?: "en"
    val vm: DigestViewModel = viewModel {
        DigestViewModel(
            cloud = CloudText(
                generate = { task, prompt, schema, system -> container.ai.generateOrNull(task, prompt, schema, system) },
                readPrompt = container::readPrompt,
            ),
            initialUiLang = uiLang,
        )
    }
    val state by vm.state.collectAsStateWithLifecycle()
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    val config by container.remoteConfig.config.collectAsStateWithLifecycle()
    val cloudReady = online && container.firebaseAvailable
    val translateOn = config.featureTranslate

    Column(
        modifier = modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(
            stringResource(R.string.digest_title),
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        Text(stringResource(R.string.digest_intro), style = MaterialTheme.typography.bodyLarge)

        if (!cloudReady) {
            UnavailableCard(
                stringResource(if (!container.firebaseAvailable) R.string.digest_unavailable_no_firebase else R.string.digest_unavailable_offline),
            )
        }

        OutlinedTextField(
            value = state.input,
            onValueChange = vm::onInput,
            modifier = Modifier.fillMaxWidth().heightIn(min = 160.dp),
            label = { Text(stringResource(R.string.digest_input_label)) },
            placeholder = { Text(stringResource(R.string.digest_input_placeholder)) },
            trailingIcon = {
                if (state.input.isNotEmpty()) {
                    IconButton(onClick = vm::clear) {
                        Icon(Icons.Filled.Clear, contentDescription = stringResource(R.string.action_clear))
                    }
                }
            },
        )
        OutlinedTextField(
            value = state.sourceName,
            onValueChange = vm::onSourceName,
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            label = { Text(stringResource(R.string.digest_source_label)) },
            supportingText = { Text(stringResource(R.string.digest_source_help)) },
        )

        SectionTitle(stringResource(R.string.digest_out_lang))
        LangChips(
            options = listOf("tr" to stringResource(R.string.settings_language_tr), "en" to stringResource(R.string.settings_language_en)),
            selected = state.outLang,
            onSelect = vm::setOutLang,
        )

        Button(
            onClick = vm::summarise,
            enabled = cloudReady && state.input.isNotBlank() && !state.running,
            modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
        ) { Text(stringResource(R.string.digest_action_summarise)) }

        LiveStatus {
            when {
                state.running -> Busy(stringResource(R.string.digest_running), onCancel = vm::cancel)
                state.digestFailure != null -> ErrorText(stringResource(failureText(state.digestFailure!!)))
            }
        }

        state.digest?.let { d -> DigestCard(d) }

        // Offline / failure fallback: the original text stays readable, with links found in it (no AI).
        if (state.input.isNotBlank() && (state.digest == null)) {
            val links = state.localLinks
            if (links.isNotEmpty()) {
                SectionTitle(stringResource(R.string.digest_links_in_text))
                LinkList(links)
            }
            if (!cloudReady) {
                SectionTitle(stringResource(R.string.digest_original))
                Text(state.input, style = MaterialTheme.typography.bodyMedium)
            }
        }

        if (translateOn) {
            TranslateSection(state = state, vm = vm, cloudReady = cloudReady)
        }
        Text(
            stringResource(R.string.digest_footer),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.size(40.dp))
    }
}

@Composable
private fun DigestCard(d: DigestViewModel.Digest) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    stringResource(R.string.digest_result_title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                SourceBadge(d.source)
            }
            d.parsed.lines.forEachIndexed { i, line ->
                Column(Modifier.semantics(mergeDescendants = true) {}) {
                    Text("${i + 1}. ${line.text}", style = MaterialTheme.typography.bodyLarge)
                    if (line.unknownNumbers.isNotEmpty()) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Icon(Icons.Filled.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(16.dp))
                            Text(
                                stringResource(R.string.digest_unknown_numbers, line.unknownNumbers.joinToString(", ")),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                    }
                }
            }
            if (d.links.isNotEmpty()) {
                Text(stringResource(R.string.digest_links), style = MaterialTheme.typography.titleSmall, modifier = Modifier.semantics { heading() })
                LinkList(d.links)
            }
            if (d.parsed.droppedLinks > 0) {
                Text(
                    stringResource(R.string.digest_dropped_links, d.parsed.droppedLinks),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(
                stringResource(R.string.digest_check_original),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun TranslateSection(state: DigestViewModel.UiState, vm: DigestViewModel, cloudReady: Boolean) {
    SectionTitle(stringResource(R.string.digest_translate_title))
    Text(
        stringResource(if (state.digest != null) R.string.digest_translate_what_digest else R.string.digest_translate_what_text),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    LangChips(
        options = Languages.TARGETS.map { it.code to it.label },
        selected = state.target.code,
        onSelect = { vm.setTarget(Languages.find(it)) },
    )
    FilledTonalButton(
        onClick = vm::translate,
        enabled = cloudReady && state.translateInput.isNotEmpty() && !state.translating && !state.running,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp),
    ) {
        Icon(Icons.Filled.Translate, contentDescription = null)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.digest_action_translate, state.target.label))
    }
    if (!cloudReady) {
        Text(
            stringResource(R.string.digest_translate_offline),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
    LiveStatus {
        when {
            state.translating -> Busy(stringResource(R.string.digest_translating), onCancel = vm::cancel)
            state.translateFailure != null -> ErrorText(stringResource(failureText(state.translateFailure)))
        }
    }
    state.translation?.let { t ->
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        stringResource(R.string.digest_translation_title, t.target.label),
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.weight(1f).semantics { heading() },
                    )
                    SourceBadge(t.source)
                }
                Text(
                    t.parsed.text,
                    style = MaterialTheme.typography.bodyLarge.copy(
                        textDirection = if (t.target.rtl) TextDirection.Rtl else TextDirection.Content,
                    ),
                )
                if (t.parsed.missingCodes.isNotEmpty()) {
                    ErrorText(stringResource(R.string.digest_missing_codes, t.parsed.missingCodes.joinToString(" ")))
                }
                Text(
                    stringResource(R.string.digest_translation_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

// ------------------------------------------------------------------------------------------------ pieces

private fun failureText(f: CloudFailure): Int = when (f) {
    CloudFailure.NO_PROMPT -> R.string.digest_failed_prompt
    CloudFailure.NO_AI -> R.string.digest_failed_ai
    CloudFailure.INVALID_OUTPUT -> R.string.digest_failed_invalid
}

@Composable
private fun SectionTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.semantics { heading() })
}

/** Polite live region for progress and error messages. */
@Composable
private fun LiveStatus(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }) { content() }
}

@Composable
private fun Busy(text: String, onCancel: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 3.dp)
        Text(text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        TextButton(onClick = onCancel, modifier = Modifier.heightIn(min = 48.dp)) { Text(stringResource(R.string.digest_action_cancel)) }
    }
}

@Composable
private fun ErrorText(text: String) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(Icons.Filled.Warning, contentDescription = null, tint = MaterialTheme.colorScheme.error)
        Text(text, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun UnavailableCard(text: String) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer),
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
    ) {
        Row(Modifier.padding(14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Icon(Icons.Filled.CloudOff, contentDescription = null, tint = MaterialTheme.colorScheme.onSecondaryContainer)
            Text(text, color = MaterialTheme.colorScheme.onSecondaryContainer, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LangChips(options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        options.forEach { (code, label) ->
            FilterChip(
                selected = selected == code,
                onClick = { onSelect(code) },
                label = { Text(label) },
                modifier = Modifier.heightIn(min = 48.dp),
            )
        }
    }
}

@Composable
private fun LinkList(links: List<ExtractedLink>) {
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        links.forEach { link ->
            TextButton(
                onClick = {
                    runCatching {
                        context.startActivity(
                            Intent(Intent.ACTION_VIEW, Uri.parse(link.href)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                        )
                    }
                },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Column {
                    Text(link.host, style = MaterialTheme.typography.labelLarge)
                    Text(link.text, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                }
            }
        }
    }
}
