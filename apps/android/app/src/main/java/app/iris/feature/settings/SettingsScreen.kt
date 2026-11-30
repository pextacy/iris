package app.iris.feature.settings

import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.os.LocaleListCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.iris.LocalAppContainer
import app.iris.R
import app.iris.feature.guide.GuidesVersionNotice
import app.iris.feature.guide.LastCheckText
import app.iris.firebase.AppCheck
import app.iris.firebase.AppCheckState
import app.iris.firebase.CloudFailure
import app.iris.firebase.CloudState
import app.iris.firebase.GuidesVersionStatus
import app.iris.firebase.PromptOrigin
import app.iris.firebase.OnDeviceState
import app.iris.ui.CodeTextStyle
import app.iris.ui.LocalIrisStatusColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun SettingsScreen(modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        LanguageSection()
        AiStatusSection()
        AppCheckSection()
        ContentVersionsSection()
        AccountSection()
        AboutSection()
    }
}

@Composable
private fun SettingsCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
            content()
        }
    }
}

@Composable
private fun StatusRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = 12.dp))
    }
}

// ---------------------------------------------------------------- language

private enum class LanguageChoice(val tag: String, val label: Int) {
    SYSTEM("", R.string.settings_language_system),
    TR("tr", R.string.settings_language_tr),
    EN("en", R.string.settings_language_en),
}

@Composable
private fun LanguageSection() {
    var current by remember {
        mutableStateOf(
            AppCompatDelegate.getApplicationLocales().toLanguageTags().substringBefore('-').let { tag ->
                LanguageChoice.entries.firstOrNull { it.tag == tag && tag.isNotEmpty() } ?: LanguageChoice.SYSTEM
            }
        )
    }
    SettingsCard(stringResource(R.string.settings_language)) {
        Column(Modifier.selectableGroup()) {
            LanguageChoice.entries.forEach { choice ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .selectable(
                            selected = current == choice,
                            role = Role.RadioButton,
                            onClick = {
                                current = choice
                                AppCompatDelegate.setApplicationLocales(
                                    if (choice.tag.isEmpty()) LocaleListCompat.getEmptyLocaleList()
                                    else LocaleListCompat.forLanguageTags(choice.tag)
                                )
                            },
                        )
                        .padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = current == choice, onClick = null)
                    Text(stringResource(choice.label), modifier = Modifier.padding(start = 12.dp))
                }
            }
        }
    }
}

// ---------------------------------------------------------------- AI status

@Composable
private fun AiStatusSection() {
    val container = LocalAppContainer.current
    val scope = rememberCoroutineScope()
    val onDevice by container.ai.onDevice.collectAsStateWithLifecycle()
    val online by container.connectivity.online.collectAsStateWithLifecycle()
    val config by container.remoteConfig.config.collectAsStateWithLifecycle()
    val lastCloudError by container.ai.lastCloudError.collectAsStateWithLifecycle()
    val lastCloudFailure by container.ai.lastCloudFailure.collectAsStateWithLifecycle()
    val appCheck by AppCheck.state.collectAsStateWithLifecycle()
    val colors = LocalIrisStatusColors.current

    SettingsCard(stringResource(R.string.settings_ai_title)) {
        StatusRow(
            stringResource(R.string.settings_firebase),
            stringResource(if (container.firebaseAvailable) R.string.settings_configured else R.string.settings_not_configured),
        )
        StatusRow(
            stringResource(R.string.settings_network),
            stringResource(if (online) R.string.settings_online else R.string.settings_offline),
        )
        StatusRow(stringResource(R.string.settings_on_device), onDeviceLabel(onDevice))
        (onDevice as? OnDeviceState.Downloading)?.let { d ->
            val f = d.fraction
            if (f != null) LinearProgressIndicator(progress = { f }, modifier = Modifier.fillMaxWidth())
            else LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        }
        // lastCloudError participates so the row recomposes after a failed call.
        val cloud = remember(online, lastCloudError, container.firebaseAvailable) { container.ai.cloudState() }
        StatusRow(stringResource(R.string.settings_cloud), cloudLabel(cloud))
        StatusRow(
            stringResource(R.string.settings_appcheck_state),
            appCheckLabel(if (container.firebaseAvailable) appCheck else AppCheckState.NOT_CONFIGURED),
        )
        StatusRow(stringResource(R.string.settings_cloud_model), config.cloudModel)
        if (cloud == CloudState.FAILED && lastCloudFailure == CloudFailure.APP_CHECK) {
            Text(
                stringResource(R.string.settings_cloud_appcheck_rejected),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
            )
        }

        if (!container.firebaseAvailable) {
            Text(
                stringResource(R.string.settings_ai_fallback_note),
                style = MaterialTheme.typography.bodyMedium,
                color = colors.offline,
            )
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                enabled = container.firebaseAvailable && onDevice !is OnDeviceState.Checking &&
                    onDevice !is OnDeviceState.Downloading,
                onClick = { scope.launch { container.ai.refreshOnDeviceStatus() } },
            ) { Text(stringResource(R.string.settings_ai_check)) }
            if (onDevice == OnDeviceState.Downloadable || onDevice is OnDeviceState.Failed) {
                OutlinedButton(
                    enabled = online,
                    onClick = { container.scope.launch { container.ai.downloadOnDeviceModel() } },
                ) { Text(stringResource(R.string.settings_ai_download)) }
            }
        }
        if (onDevice == OnDeviceState.Downloadable && !online) {
            Text(stringResource(R.string.settings_ai_download_needs_network), style = MaterialTheme.typography.bodySmall)
        }
    }
}

@Composable
private fun onDeviceLabel(s: OnDeviceState): String = when (s) {
    OnDeviceState.Unknown, OnDeviceState.Checking -> stringResource(R.string.ai_state_checking)
    OnDeviceState.Available -> stringResource(R.string.ai_state_available)
    OnDeviceState.Downloadable -> stringResource(R.string.ai_state_downloadable)
    is OnDeviceState.Downloading -> s.fraction?.let {
        stringResource(R.string.ai_state_downloading_pct, (it * 100).toInt())
    } ?: stringResource(R.string.ai_state_downloading)
    OnDeviceState.Unavailable -> stringResource(R.string.ai_state_unavailable)
    OnDeviceState.NotConfigured -> stringResource(R.string.ai_state_not_configured)
    is OnDeviceState.Failed -> stringResource(R.string.ai_state_failed)
}

@Composable
private fun cloudLabel(s: CloudState): String = when (s) {
    CloudState.NOT_CONFIGURED -> stringResource(R.string.cloud_unavailable)
    CloudState.OFFLINE -> stringResource(R.string.cloud_offline)
    CloudState.READY -> stringResource(R.string.cloud_ready)
    CloudState.FAILED -> stringResource(R.string.cloud_failed)
}

@Composable
private fun appCheckLabel(s: AppCheckState): String = when (s) {
    AppCheckState.NOT_CONFIGURED -> stringResource(R.string.settings_appcheck_state_off)
    AppCheckState.NOT_CHECKED -> stringResource(R.string.settings_appcheck_state_not_checked)
    AppCheckState.OK -> stringResource(R.string.settings_appcheck_ok)
    AppCheckState.TOKEN_FAILED -> stringResource(R.string.settings_appcheck_state_token_failed)
    AppCheckState.REJECTED -> stringResource(R.string.settings_appcheck_state_rejected)
}

// ---------------------------------------------------------------- guide pack and prompt versions

@Composable
private fun ContentVersionsSection() {
    val container = LocalAppContainer.current
    val config by container.remoteConfig.config.collectAsStateWithLifecycle()
    val lastCheck by container.remoteConfig.lastCheckMillis.collectAsStateWithLifecycle()
    // Recomputed off the main thread whenever fetched Remote Config values change.
    val guidesState = produceState<GuidesVersionStatus>(GuidesVersionStatus.Unknown, config) {
        value = withContext(Dispatchers.Default) { container.guidesVersionStatus() }
    }
    val guides = guidesState.value
    val prompts by produceState(container.prompts.status(), config) {
        value = withContext(Dispatchers.IO) { container.prompts.refreshStatus() }
    }

    SettingsCard(stringResource(R.string.settings_versions_title)) {
        StatusRow(
            stringResource(R.string.settings_guides_bundled),
            when (guides) {
                is GuidesVersionStatus.Current -> guides.version
                is GuidesVersionStatus.Differs -> guides.bundled
                GuidesVersionStatus.Unknown -> "-"
            },
        )
        StatusRow(stringResource(R.string.settings_guides_latest), config.guidesVersion.ifBlank { "-" })
        if (guides is GuidesVersionStatus.Differs) {
            GuidesVersionNotice(guides, lastCheck)
        } else {
            LastCheckText(lastCheck)
        }
        StatusRow(
            stringResource(R.string.settings_prompts_version),
            stringResource(
                if (prompts.origin == PromptOrigin.REMOTE) R.string.settings_prompts_remote
                else R.string.settings_prompts_bundled,
                prompts.activeVersion,
            ),
        )
        Text(stringResource(R.string.settings_prompts_note), style = MaterialTheme.typography.bodySmall)
    }
}

// ---------------------------------------------------------------- App Check

@Composable
private fun AppCheckSection() {
    val container = LocalAppContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    @Suppress("DEPRECATION") val clipboard = LocalClipboardManager.current

    var activeSecret by remember { mutableStateOf(AppCheck.activeDebugSecret(context)) }
    var input by rememberSaveable { mutableStateOf(AppCheck.userDebugToken(context).orEmpty()) }
    var reveal by rememberSaveable { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    var checkResult by remember { mutableStateOf<Boolean?>(null) }
    var checking by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) { activeSecret = AppCheck.activeDebugSecret(context) }

    SettingsCard(stringResource(R.string.settings_appcheck_title)) {
        StatusRow(
            stringResource(R.string.settings_appcheck_provider),
            stringResource(
                if (AppCheck.usesDebugProvider) R.string.settings_appcheck_debug else R.string.settings_appcheck_play_integrity
            ),
        )
        if (!container.firebaseAvailable) {
            Text(stringResource(R.string.settings_appcheck_no_firebase), style = MaterialTheme.typography.bodyMedium)
            return@SettingsCard
        }

        if (AppCheck.usesDebugProvider) {
            Text(stringResource(R.string.settings_appcheck_active_secret), style = MaterialTheme.typography.labelLarge)
            val secret = activeSecret
            if (secret == null) {
                Text(stringResource(R.string.settings_appcheck_secret_pending), style = MaterialTheme.typography.bodyMedium)
            } else {
                Text(
                    if (reveal) secret else mask(secret),
                    style = CodeTextStyle,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = { reveal = !reveal }) {
                        Text(stringResource(if (reveal) R.string.action_hide else R.string.action_show))
                    }
                    TextButton(onClick = { clipboard.setText(AnnotatedString(secret)) }) {
                        Text(stringResource(R.string.action_copy))
                    }
                }
            }

            OutlinedTextField(
                value = input,
                onValueChange = { input = it.trim(); saved = false },
                label = { Text(stringResource(R.string.settings_appcheck_enter_token)) },
                singleLine = true,
                visualTransformation = if (reveal) VisualTransformation.None else PasswordVisualTransformation(),
                modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(onClick = {
                    AppCheck.setUserDebugToken(context, input)
                    saved = true
                }) { Text(stringResource(R.string.action_save)) }
                if (input.isNotEmpty()) {
                    TextButton(onClick = {
                        input = ""
                        AppCheck.setUserDebugToken(context, null)
                        saved = true
                    }) { Text(stringResource(R.string.action_clear)) }
                }
            }
            if (saved) {
                Text(stringResource(R.string.settings_appcheck_restart_note), style = MaterialTheme.typography.bodySmall)
            }
            Text(stringResource(R.string.settings_appcheck_help), style = MaterialTheme.typography.bodySmall)
        }

        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            OutlinedButton(
                enabled = !checking,
                onClick = {
                    checking = true
                    scope.launch {
                        checkResult = AppCheck.check()
                        activeSecret = AppCheck.activeDebugSecret(context)
                        checking = false
                    }
                },
            ) { Text(stringResource(R.string.settings_appcheck_test)) }
            when (checkResult) {
                true -> Text(stringResource(R.string.settings_appcheck_ok), color = LocalIrisStatusColors.current.safe)
                false -> Text(stringResource(R.string.settings_appcheck_failed), color = MaterialTheme.colorScheme.error)
                null -> Unit
            }
        }
    }
}

private fun mask(secret: String): String =
    if (secret.length <= 8) "••••" else secret.take(4) + "••••••••" + secret.takeLast(4)

// ---------------------------------------------------------------- account

@Composable
private fun AccountSection() {
    val container = LocalAppContainer.current
    val uid by container.auth.uid.collectAsStateWithLifecycle()
    SettingsCard(stringResource(R.string.settings_account_title)) {
        StatusRow(
            stringResource(R.string.settings_account_anonymous),
            uid?.let { it.take(6) + "…" } ?: stringResource(R.string.settings_account_signed_out),
        )
        Text(stringResource(R.string.settings_account_note), style = MaterialTheme.typography.bodySmall)
    }
}

// ---------------------------------------------------------------- about

@Composable
private fun AboutSection() {
    SettingsCard(stringResource(R.string.settings_about_title)) {
        Text(stringResource(R.string.disclaimer_not_official), style = MaterialTheme.typography.bodyMedium)
        Text(stringResource(R.string.disclaimer_privacy), style = MaterialTheme.typography.bodyMedium)
    }
}
