import AVFoundation
import Foundation
import Observation
import Speech

/// Hold-to-talk voice input with the Speech framework.
///
/// Recognition runs on the device whenever the recognizer supports it for the chosen language
/// (`requiresOnDeviceRecognition`), so it works offline and audio never leaves the phone. If the
/// language has no on-device recognizer, Apple's server recognizer is used and the UI says so.
/// Audio is captured only between `start` and `stop` and is never stored.
@MainActor
@Observable
final class SpeechRecorder {
    private(set) var isRecording = false
    /// True while waiting for permissions or the final result after release.
    private(set) var isBusy = false
    /// Live transcript of the current recording.
    private(set) var partial = ""
    /// Localized error for the last attempt, if any.
    private(set) var errorMessage: String?
    /// Whether the last/current recording used on-device recognition.
    private(set) var usedOnDevice: Bool?

    private var engine: AVAudioEngine?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var onFinal: ((String) -> Void)?
    private var wantsRecording = false
    private var delivered = false
    /// Bumped for every recording, so late callbacks or the safety-net timer of a previous recording can never
    /// stop or deliver the current one (hold, release, hold again within a few seconds).
    private var generation = 0

    /// Whether the recognizer for a locale can run fully on the device.
    static func supportsOnDevice(localeId: String) -> Bool {
        SFSpeechRecognizer(locale: Locale(identifier: localeId))?.supportsOnDeviceRecognition ?? false
    }

    /// Marks the start of a press. Call it synchronously when the press begins, before `start` runs in a Task,
    /// so a release (`stop()`) that lands before `start` gets to run is not lost.
    func beginPress() {
        wantsRecording = true
    }

    /// Starts recording. `onFinal` receives the transcript once after `stop()` (if any speech was heard).
    /// Does nothing unless `beginPress()` was called and the press has not been released yet.
    func start(localeId: String, onFinal: @escaping (String) -> Void) async {
        guard !isRecording, !isBusy, wantsRecording else { return }
        errorMessage = nil
        partial = ""
        isBusy = true
        defer { if !isRecording { isBusy = false } }

        guard await Self.requestSpeechAuthorization() else {
            errorMessage = L("voice.error.speechDenied", table: "FeatureComposer")
            wantsRecording = false
            return
        }
        guard await AVAudioApplication.requestRecordPermission() else {
            errorMessage = L("voice.error.micDenied", table: "FeatureComposer")
            wantsRecording = false
            return
        }
        // The user may have let go while a permission prompt was showing.
        guard wantsRecording else { return }

        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: localeId)) else {
            errorMessage = L("voice.error.language", table: "FeatureComposer")
            return
        }
        let onDevice = recognizer.supportsOnDeviceRecognition
        guard recognizer.isAvailable || onDevice else {
            errorMessage = L("voice.error.unavailable", table: "FeatureComposer")
            return
        }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        request.addsPunctuation = true
        if onDevice { request.requiresOnDeviceRecognition = true }
        usedOnDevice = onDevice

        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
        } catch {
            errorMessage = L("voice.error.audio", table: "FeatureComposer")
            return
        }

        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            errorMessage = L("voice.error.noMic", table: "FeatureComposer")
            Self.deactivateSession()
            return
        }
        Self.installTap(on: input, format: format, request: request)
        engine.prepare()
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            errorMessage = L("voice.error.audio", table: "FeatureComposer")
            Self.deactivateSession()
            return
        }

        generation += 1
        let gen = generation
        self.engine = engine
        self.request = request
        self.onFinal = onFinal
        self.delivered = false
        self.isRecording = true
        self.task = Self.recognitionTask(recognizer: recognizer, request: request) { [weak self] text, isFinal, failed in
            Task { @MainActor in
                guard let self, self.generation == gen else { return }
                self.handle(text: text, isFinal: isFinal, failed: failed)
            }
        }
        // If the user released during set-up, stop right away.
        if !wantsRecording { stop() }
    }

    /// Stops capturing audio; the final transcript is delivered to `onFinal` shortly after.
    func stop() {
        wantsRecording = false
        guard isRecording else { return }
        isRecording = false
        isBusy = true
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
        }
        engine = nil
        request?.endAudio()
        // Safety net: if no final result arrives, deliver what we have (only for this recording).
        let gen = generation
        Task { @MainActor [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard let self, self.generation == gen else { return }
            self.finish()
        }
    }

    /// Cancels without delivering a transcript.
    func cancel() {
        wantsRecording = false
        onFinal = nil
        task?.cancel()
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
        }
        cleanUp()
    }

    private func handle(text: String?, isFinal: Bool, failed: Bool) {
        if let text, !text.isEmpty { partial = text }
        if isFinal || failed {
            if failed && partial.isEmpty && !isRecording && !delivered {
                errorMessage = L("voice.error.noSpeech", table: "FeatureComposer")
            }
            if isRecording {
                // Recognizer gave up while still recording (e.g. long silence): stop audio too.
                if let engine {
                    engine.stop()
                    engine.inputNode.removeTap(onBus: 0)
                }
                engine = nil
                isRecording = false
            }
            finish()
        }
    }

    private func finish() {
        guard !delivered else { return }
        delivered = true
        let text = partial.trimmingCharacters(in: .whitespacesAndNewlines)
        let callback = onFinal
        cleanUp()
        if !text.isEmpty { callback?(text) }
    }

    private func cleanUp() {
        task?.finish()
        task = nil
        request = nil
        engine = nil
        onFinal = nil
        isRecording = false
        isBusy = false
        Self.deactivateSession()
    }

    // MARK: Non-isolated helpers (audio and recognition callbacks run off the main thread)

    nonisolated private static func installTap(on input: AVAudioInputNode, format: AVAudioFormat,
                                               request: SFSpeechAudioBufferRecognitionRequest) {
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
        }
    }

    nonisolated private static func recognitionTask(
        recognizer: SFSpeechRecognizer,
        request: SFSpeechAudioBufferRecognitionRequest,
        update: @escaping @Sendable (String?, Bool, Bool) -> Void
    ) -> SFSpeechRecognitionTask {
        recognizer.recognitionTask(with: request) { result, error in
            update(result?.bestTranscription.formattedString, result?.isFinal ?? false, error != nil)
        }
    }

    nonisolated private static func requestSpeechAuthorization() async -> Bool {
        let current = SFSpeechRecognizer.authorizationStatus()
        if current == .authorized { return true }
        if current == .denied || current == .restricted { return false }
        return await withCheckedContinuation { (cont: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { status in
                cont.resume(returning: status == .authorized)
            }
        }
    }

    nonisolated private static func deactivateSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
