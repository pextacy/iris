package app.iris.feature.composer

import android.Manifest
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat

/**
 * Voice input, offline preferred.
 *
 * 1. In-app [SpeechRecognizer] (on-device recognizer on Android 12+ when available, otherwise the default
 *    recognizer with EXTRA_PREFER_OFFLINE). Needs RECORD_AUDIO, requested at the moment the user taps the mic.
 * 2. If RECORD_AUDIO is not declared in the manifest, denied, or the in-app recognizer is unavailable: the system
 *    voice activity (RecognizerIntent.ACTION_RECOGNIZE_SPEECH, also offline preferred). It needs no app permission.
 *
 * The transcript is shown in the text field for the user to check; it is never sent anywhere by itself.
 */
@Stable
class VoiceInputController internal constructor() {
    var listening by mutableStateOf(false)
        internal set
    var error by mutableStateOf<VoiceError?>(null)
        internal set
    internal var startImpl: () -> Unit = {}
    internal var stopImpl: () -> Unit = {}

    fun start() = startImpl()
    fun stop() = stopImpl()
    fun clearError() { error = null }
}

enum class VoiceError { NOT_AVAILABLE, NO_MATCH, NETWORK, PERMISSION, OTHER }

@Composable
fun rememberVoiceInput(
    languageTag: String,
    onPartial: (String) -> Unit,
    onFinal: (String) -> Unit,
): VoiceInputController {
    val context = LocalContext.current
    val controller = remember { VoiceInputController() }
    val partial by rememberUpdatedState(onPartial)
    val final by rememberUpdatedState(onFinal)
    val lang by rememberUpdatedState(languageTag)
    val session = remember { RecognizerSession(context.applicationContext) }

    DisposableEffect(session) { onDispose { session.destroy() } }

    val systemActivity = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        controller.listening = false
        if (res.resultCode == Activity.RESULT_OK) {
            val text = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()
            if (!text.isNullOrBlank()) final(text) else controller.error = VoiceError.NO_MATCH
        }
    }

    fun launchSystemActivity() {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        try {
            controller.listening = true
            systemActivity.launch(intent)
        } catch (_: ActivityNotFoundException) {
            controller.listening = false
            controller.error = VoiceError.NOT_AVAILABLE
        } catch (t: Throwable) {
            controller.listening = false
            controller.error = VoiceError.OTHER
        }
    }

    fun startInApp() {
        controller.error = null
        controller.listening = true
        session.start(
            languageTag = lang,
            onPartial = { partial(it) },
            onFinal = { text ->
                controller.listening = false
                final(text)
            },
            onError = { err ->
                controller.listening = false
                if (err == VoiceError.NOT_AVAILABLE) launchSystemActivity() else controller.error = err
            },
        )
    }

    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) startInApp() else launchSystemActivity()
    }

    controller.startImpl = start@{
        controller.error = null
        val inAppPossible = isRecordAudioDeclared(context) && SpeechRecognizer.isRecognitionAvailable(context)
        if (!inAppPossible) {
            launchSystemActivity()
            return@start
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            startInApp()
        } else {
            permission.launch(Manifest.permission.RECORD_AUDIO)
        }
    }
    controller.stopImpl = {
        session.stop()
    }
    return controller
}

private fun isRecordAudioDeclared(context: Context): Boolean = try {
    val info = if (Build.VERSION.SDK_INT >= 33) {
        context.packageManager.getPackageInfo(
            context.packageName,
            PackageManager.PackageInfoFlags.of(PackageManager.GET_PERMISSIONS.toLong()),
        )
    } else {
        @Suppress("DEPRECATION")
        context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS)
    }
    info.requestedPermissions?.contains(Manifest.permission.RECORD_AUDIO) == true
} catch (_: Throwable) {
    false
}

/** Wraps one SpeechRecognizer at a time. Must be used from the main thread (Compose callbacks are). */
private class RecognizerSession(private val context: Context) {
    private var recognizer: SpeechRecognizer? = null

    fun start(
        languageTag: String,
        onPartial: (String) -> Unit,
        onFinal: (String) -> Unit,
        onError: (VoiceError) -> Unit,
        allowOnDevice: Boolean = true,
    ) {
        destroy()
        val useOnDevice = allowOnDevice && Build.VERSION.SDK_INT >= 31 &&
            runCatching { SpeechRecognizer.isOnDeviceRecognitionAvailable(context) }.getOrDefault(false)
        val r = try {
            if (useOnDevice) SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            else SpeechRecognizer.createSpeechRecognizer(context)
        } catch (t: Throwable) {
            Log.w(TAG, "SpeechRecognizer unavailable", t)
            onError(VoiceError.NOT_AVAILABLE)
            return
        }
        recognizer = r
        var lastPartial = ""
        r.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) = Unit
            override fun onBeginningOfSpeech() = Unit
            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit
            override fun onEndOfSpeech() = Unit
            override fun onEvent(eventType: Int, params: Bundle?) = Unit

            override fun onPartialResults(partialResults: Bundle?) {
                val text = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                if (!text.isNullOrBlank()) {
                    lastPartial = text
                    onPartial(text)
                }
            }

            override fun onResults(results: Bundle?) {
                val text = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()
                    ?.takeIf { it.isNotBlank() } ?: lastPartial
                destroy()
                if (text.isNotBlank()) onFinal(text) else onError(VoiceError.NO_MATCH)
            }

            override fun onError(error: Int) {
                destroy()
                val languageMissing = Build.VERSION.SDK_INT >= 31 &&
                    (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                        error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)
                when {
                    // On-device pack for this language missing: retry with the default recognizer (offline preferred).
                    useOnDevice && languageMissing ->
                        start(languageTag, onPartial, onFinal, onError, allowOnDevice = false)
                    lastPartial.isNotBlank() &&
                        (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) ->
                        onFinal(lastPartial)
                    else -> onError(
                        when (error) {
                            SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> VoiceError.NO_MATCH
                            SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
                            SpeechRecognizer.ERROR_SERVER -> VoiceError.NETWORK
                            SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> VoiceError.PERMISSION
                            SpeechRecognizer.ERROR_CLIENT, SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> VoiceError.NOT_AVAILABLE
                            else -> if (languageMissing) VoiceError.NOT_AVAILABLE else VoiceError.OTHER
                        },
                    )
                }
            }
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE, languageTag)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        try {
            r.startListening(intent)
        } catch (t: Throwable) {
            Log.w(TAG, "startListening failed", t)
            destroy()
            onError(VoiceError.NOT_AVAILABLE)
        }
    }

    fun stop() {
        runCatching { recognizer?.stopListening() }
    }

    fun destroy() {
        runCatching { recognizer?.destroy() }
        recognizer = null
    }

    private companion object {
        const val TAG = "IrisVoice"
    }
}
