package app.iris.feature.guide

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.FormatQuote
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.automirrored.filled.Notes
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import app.iris.LocalAppContainer
import app.iris.R
import app.iris.core.guard.AnswerGuard
import app.iris.core.retrieval.GuideSource
import app.iris.core.retrieval.Lang
import app.iris.core.retrieval.Passage
import app.iris.firebase.AiSource
import app.iris.firebase.GuidesVersionCheck
import app.iris.firebase.GuidesVersionStatus
import app.iris.ui.Call112Button
import app.iris.ui.IrisBadge
import app.iris.ui.LocalIrisStatusColors
import app.iris.ui.SourceBadge

/**
 * Guide Q&A, strictly from the stored official guide packs (guides/<lang>/pack.json, packaged as assets).
 * Ask: a medical-diagnosis question -> "call 112" with no model call (guide passages offered collapsed);
 * otherwise BM25 top-k -> nothing above the threshold -> "not in the guide, call 112"; otherwise the passages are
 * shown at once and, when an AI path exists, a guarded guide_answer (PREFER_ON_DEVICE) is added above them
 * with an on-device / cloud badge. Browse: sections in pack order.
 */
@Composable
fun GuideScreen(modifier: Modifier = Modifier) {
    val container = LocalAppContainer.current
    val uiLang = LocalConfiguration.current.locales[0]?.language
    val initialLang = if (uiLang == "tr") Lang.TR else Lang.EN
    val vm: GuideViewModel = viewModel { GuideViewModel(container, initialLang) }
    val state by vm.state.collectAsStateWithLifecycle()
    val config by container.remoteConfig.config.collectAsStateWithLifecycle()
    val lastCheck by container.remoteConfig.lastCheckMillis.collectAsStateWithLifecycle()
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    val packVersion = (state.pack as? PackState.Ready)?.guide?.pack?.version
    val versionStatus = GuidesVersionCheck.compare(packVersion, config.guidesVersion)

    LazyColumn(
        modifier = modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item(key = "header") { Header() }
        item(key = "lang") { LangSelector(state.lang, vm::setLang) }
        item(key = "mode") { ModeSelector(state.mode, vm::setMode) }
        if (versionStatus is GuidesVersionStatus.Differs) {
            item(key = "version-notice") { GuidesVersionNotice(versionStatus, lastCheck) }
        }

        when (val pack = state.pack) {
            PackState.Loading -> item(key = "loading") { LoadingRow(stringResource(R.string.guide_loading)) }
            PackState.Missing -> item(key = "missing") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    NoticeCard(stringResource(R.string.guide_missing))
                    Call112Button()
                }
            }
            is PackState.Ready -> when (state.mode) {
                GuideMode.ASK -> askContent(
                    state, pack.guide, vm,
                    explainAvailable = canExplain(state.result, online, container.firebaseAvailable),
                )
                GuideMode.BROWSE -> browseContent(state, pack.guide, vm)
            }
        }

        item(key = "footer") {
            Footer(packVersion = packVersion, remoteVersion = config.guidesVersion, lastCheck = lastCheck)
        }
    }
}

// ------------------------------------------------------------------ header and selectors

@Composable
private fun Header() {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            stringResource(R.string.guide_title),
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        Text(
            stringResource(R.string.guide_subtitle),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun LangSelector(selected: Lang, onSelect: (Lang) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(stringResource(R.string.guide_lang_label), style = MaterialTheme.typography.labelLarge)
        val options = listOf(Lang.TR to R.string.guide_lang_tr, Lang.EN to R.string.guide_lang_en)
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
            options.forEachIndexed { i, (lang, label) ->
                SegmentedButton(
                    selected = selected == lang,
                    onClick = { onSelect(lang) },
                    shape = SegmentedButtonDefaults.itemShape(index = i, count = options.size),
                ) { Text(stringResource(label)) }
            }
        }
    }
}

@Composable
private fun ModeSelector(selected: GuideMode, onSelect: (GuideMode) -> Unit) {
    val options = listOf(GuideMode.ASK to R.string.guide_mode_ask, GuideMode.BROWSE to R.string.guide_mode_browse)
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        options.forEachIndexed { i, (mode, label) ->
            SegmentedButton(
                selected = selected == mode,
                onClick = { onSelect(mode) },
                shape = SegmentedButtonDefaults.itemShape(index = i, count = options.size),
            ) { Text(stringResource(label)) }
        }
    }
}

// ------------------------------------------------------------------ ask

private val EXAMPLES: Map<Lang, List<String>> = mapOf(
    Lang.TR to listOf(
        "Gaz kokusu var, ne yapmalıyım?",
        "Enkaz altında kaldım",
        "Deprem çantasında ne olmalı?",
        "Kanama nasıl durdurulur?",
    ),
    Lang.EN to listOf(
        "I smell gas, what should I do?",
        "I am trapped under debris",
        "What goes in an emergency kit?",
        "How do I stop bleeding?",
    ),
)

private fun LazyListScope.askContent(
    state: GuideUiState,
    guide: LoadedGuide,
    vm: GuideViewModel,
    explainAvailable: Boolean,
) {
    item(key = "question") {
        QuestionInput(
            question = state.question,
            examples = EXAMPLES[guide.lang].orEmpty(),
            onChange = vm::setQuestion,
            onAsk = vm::ask,
            onClear = vm::clear,
            onExample = { vm.setQuestion(it); vm.ask() },
        )
    }

    when (val result = state.result) {
        null -> Unit
        is AskResult.Medical -> {
            item(key = "medical") { MedicalCard() }
            if (result.hits.isNotEmpty()) {
                item(key = "medical-browse-" + result.question) { MedicalPassages(result, guide) }
            }
        }
        is AskResult.NotInGuide -> item(key = "not-in-guide") { NotInGuideCard(result.lang) }
        is AskResult.Found -> {
            item(key = "answer") { AnswerBlock(result) }
            item(key = "explain") { ExplainBlock(result.explain, explainAvailable, vm::explain) }
            item(key = "passages-title") {
                Text(
                    stringResource(R.string.guide_passages_title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(top = 4.dp).semantics { heading() },
                )
            }
            val quoted = (result.answer as? AnswerState.Answered)?.quotedIds.orEmpty() +
                (result.explain as? ExplainState.Answered)?.quotedIds.orEmpty()
            items(result.hits, key = { "hit-" + it.passage.id }) { hit ->
                PassageCard(
                    passage = hit.passage,
                    source = hit.source ?: guide.sourceOf(hit.passage),
                    quoted = hit.passage.id in quoted,
                    showSection = true,
                )
            }
        }
    }
}

@Composable
private fun QuestionInput(
    question: String,
    examples: List<String>,
    onChange: (String) -> Unit,
    onAsk: () -> Unit,
    onClear: () -> Unit,
    onExample: (String) -> Unit,
) {
    val keyboard = LocalSoftwareKeyboardController.current
    val submit = {
        keyboard?.hide()
        onAsk()
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = question,
            onValueChange = onChange,
            modifier = Modifier.fillMaxWidth(),
            label = { Text(stringResource(R.string.guide_question_label)) },
            placeholder = { Text(stringResource(R.string.guide_question_hint)) },
            minLines = 2,
            maxLines = 5,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { submit() }),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Button(
                onClick = submit,
                enabled = question.isNotBlank(),
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Icon(Icons.Filled.Search, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.guide_ask))
            }
            if (question.isNotEmpty()) {
                TextButton(onClick = onClear, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text(stringResource(R.string.guide_clear))
                }
            }
        }
        if (examples.isNotEmpty()) {
            Text(
                stringResource(R.string.guide_examples),
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                examples.forEach { ex ->
                    AssistChip(onClick = { keyboard?.hide(); onExample(ex) }, label = { Text(ex) })
                }
            }
        }
    }
}

@Composable
private fun AnswerBlock(result: AskResult.Found) {
    Column(
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when (val a = result.answer) {
            AnswerState.Generating -> LoadingRow(stringResource(R.string.guide_generating))
            is AnswerState.Answered -> AnswerCard(a.text, a.source)
            is AnswerState.Fallback -> FallbackCard(a.reason, a.source)
        }
    }
}

@Composable
private fun AnswerCard(text: String, source: AiSource) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    stringResource(R.string.guide_answer_title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                SourceBadge(source)
            }
            SelectionContainer {
                Text(text, style = MaterialTheme.typography.bodyLarge)
            }
            Text(
                stringResource(R.string.guide_answer_note),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                stringResource(R.string.guide_danger_note),
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

/**
 * Online "Longer explanation": an action under an answered question, then a cloud-badged card with up to 8
 * sentences copied from the same passages (sources stay in the passage cards below), or the passages-only
 * fallback when the reply fails the guard.
 */
@Composable
private fun ExplainBlock(explain: ExplainState, available: Boolean, onExplain: () -> Unit) {
    Column(
        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when (explain) {
            ExplainState.Generating -> LoadingRow(stringResource(R.string.guide_explain_generating))
            is ExplainState.Answered -> ExplainCard(explain.text, explain.source)
            is ExplainState.Fallback -> FallbackCard(explain.reason, explain.source)
            ExplainState.Idle -> Unit
        }
        if (available && (explain is ExplainState.Idle || explain is ExplainState.Fallback)) {
            OutlinedButton(onClick = onExplain, modifier = Modifier.heightIn(min = 48.dp)) {
                Icon(Icons.AutoMirrored.Filled.Notes, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.guide_explain_action))
            }
            Text(
                stringResource(R.string.guide_explain_hint),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun ExplainCard(text: String, source: AiSource) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    stringResource(R.string.guide_explain_title),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                SourceBadge(source)
            }
            SelectionContainer {
                Text(text, style = MaterialTheme.typography.bodyLarge)
            }
            Text(
                stringResource(R.string.guide_explain_note),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                stringResource(R.string.guide_danger_note),
                style = MaterialTheme.typography.bodySmall,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun FallbackCard(reason: FallbackReason, source: AiSource?) {
    val message = when (reason) {
        FallbackReason.NO_AI -> R.string.guide_fallback_no_ai
        FallbackReason.AI_FAILED -> R.string.guide_fallback_ai_failed
        FallbackReason.INVALID_OUTPUT -> R.string.guide_fallback_invalid
        FallbackReason.NOT_QUOTED -> R.string.guide_fallback_not_quoted
        FallbackReason.MODEL_NOT_IN_GUIDE -> R.string.guide_fallback_model_not_in_guide
    }
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                IrisBadge(
                    text = stringResource(R.string.guide_badge_guide_text),
                    color = LocalIrisStatusColors.current.unknown,
                    icon = Icons.AutoMirrored.Filled.MenuBook,
                )
                // The model ran but its reply was not used: still say where it ran.
                if (source != null) SourceBadge(source)
            }
            Text(stringResource(message), style = MaterialTheme.typography.bodyMedium)
            if (reason == FallbackReason.MODEL_NOT_IN_GUIDE) Call112Button()
        }
    }
}

@Composable
private fun NotInGuideCard(lang: Lang) {
    Card(
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.errorContainer,
            contentColor = MaterialTheme.colorScheme.onErrorContainer,
        ),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            // Fixed text in the guide's language, never paraphrased (packages/core NOT_IN_GUIDE).
            Text(
                AnswerGuard.notInGuide(lang),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
            )
            Text(stringResource(R.string.guide_not_in_guide_detail), style = MaterialTheme.typography.bodyMedium)
            Call112Button(Modifier.fillMaxWidth())
        }
    }
}

/** Medical-diagnosis question (MedicalQuestion): no model call, only "call 112" (web guide medicalTitle/Body). */
@Composable
private fun MedicalCard() {
    Card(
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Assertive },
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.errorContainer,
            contentColor = MaterialTheme.colorScheme.onErrorContainer,
        ),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                stringResource(R.string.guide_medical_title),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.semantics { heading() },
            )
            Text(stringResource(R.string.guide_medical_body), style = MaterialTheme.typography.bodyMedium)
            Call112Button(Modifier.fillMaxWidth())
        }
    }
}

/** The guide's own passages for a medical question, collapsed by default and shown verbatim only. */
@Composable
private fun MedicalPassages(result: AskResult.Medical, guide: LoadedGuide) {
    var expanded by rememberSaveable(result.question) { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = { expanded = !expanded }, modifier = Modifier.heightIn(min = 48.dp)) {
            Icon(if (expanded) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text(stringResource(if (expanded) R.string.guide_medical_hide else R.string.guide_medical_browse))
        }
        if (expanded) {
            result.hits.forEach { hit ->
                PassageCard(
                    passage = hit.passage,
                    source = hit.source ?: guide.sourceOf(hit.passage),
                    quoted = false,
                    showSection = true,
                )
            }
        }
    }
}

// ------------------------------------------------------------------ browse

private fun LazyListScope.browseContent(state: GuideUiState, guide: LoadedGuide, vm: GuideViewModel) {
    item(key = "sections-title") {
        Text(
            stringResource(R.string.guide_sections_title),
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.semantics { heading() },
        )
    }
    guide.sections.forEach { section ->
        val expanded = state.expandedSection == section.name
        item(key = "section-" + section.name) {
            SectionRow(section, expanded) { vm.toggleSection(section.name) }
        }
        if (expanded) {
            items(section.passages, key = { "browse-" + it.id }) { p ->
                PassageCard(p, guide.sourceOf(p), quoted = false, showSection = false)
            }
        }
    }
}

@Composable
private fun SectionRow(section: GuideSection, expanded: Boolean, onToggle: () -> Unit) {
    Column {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clickable(onClick = onToggle)
                .padding(vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f)) {
                Text(section.name, style = MaterialTheme.typography.bodyLarge)
                Text(
                    pluralStringResource(R.plurals.guide_passages_count, section.passages.size, section.passages.size),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Icon(if (expanded) Icons.Filled.ExpandLess else Icons.Filled.ExpandMore, contentDescription = null)
        }
        HorizontalDivider()
    }
}

// ------------------------------------------------------------------ shared pieces

@Composable
private fun PassageCard(passage: Passage, source: GuideSource?, quoted: Boolean, showSection: Boolean) {
    val context = LocalContext.current
    OutlinedCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (showSection || quoted) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (showSection) {
                        Text(
                            passage.section,
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.weight(1f),
                        )
                    } else {
                        Spacer(Modifier.weight(1f))
                    }
                    if (quoted) {
                        IrisBadge(
                            text = stringResource(R.string.guide_quoted),
                            color = LocalIrisStatusColors.current.onDevice,
                            icon = Icons.Filled.FormatQuote,
                        )
                    }
                }
            }
            SelectionContainer {
                Text(passage.text, style = MaterialTheme.typography.bodyLarge)
            }
            if (source != null) {
                val line = listOf(source.publisher, source.title, source.date).filter { it.isNotBlank() }.joinToString(" · ")
                if (line.isNotEmpty()) {
                    Text(
                        line,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (source.licence.isNotBlank()) {
                    Text(
                        stringResource(R.string.guide_licence, source.licence),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                if (source.url.startsWith("https://") || source.url.startsWith("http://")) {
                    TextButton(
                        onClick = {
                            try {
                                context.startActivity(
                                    Intent(Intent.ACTION_VIEW, Uri.parse(source.url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                )
                            } catch (_: ActivityNotFoundException) {
                                // No browser: the citation text above is enough.
                            }
                        },
                        contentPadding = PaddingValues(horizontal = 0.dp),
                    ) { Text(stringResource(R.string.guide_open_source)) }
                }
            }
        }
    }
}

@Composable
private fun LoadingRow(text: String) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
private fun NoticeCard(text: String) {
    OutlinedCard(Modifier.fillMaxWidth()) {
        Text(text, modifier = Modifier.padding(16.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

/**
 * Non-blocking notice: the guide pack on this phone differs from Remote Config `guides_version`. Answers keep
 * quoting the stored pack with its source and date. Also used by Settings.
 */
@Composable
internal fun GuidesVersionNotice(status: GuidesVersionStatus.Differs, lastCheck: Long?) {
    OutlinedCard(Modifier.fillMaxWidth()) {
        Row(
            Modifier.padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Icon(Icons.Filled.Info, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    stringResource(R.string.guide_version_notice, status.bundled, status.latest),
                    style = MaterialTheme.typography.bodyMedium,
                )
                Text(
                    stringResource(R.string.guide_version_notice_detail),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                LastCheckText(lastCheck)
            }
        }
    }
}

/** "Last checked: <time>" for the Remote Config version check, or "not checked online yet". */
@Composable
internal fun LastCheckText(lastCheck: Long?) {
    Text(
        if (lastCheck == null) stringResource(R.string.guide_version_never_checked)
        else stringResource(R.string.guide_version_last_check, formatCheckTime(lastCheck)),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

internal fun formatCheckTime(millis: Long): String =
    java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT, java.text.DateFormat.SHORT)
        .format(java.util.Date(millis))

@Composable
private fun Footer(packVersion: String?, remoteVersion: String, lastCheck: Long?) {
    Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        HorizontalDivider()
        Text(
            stringResource(R.string.guide_version, packVersion ?: "-", remoteVersion),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        LastCheckText(lastCheck)
        Text(
            stringResource(R.string.guide_disclaimer),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}
